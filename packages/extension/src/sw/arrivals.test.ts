// Arrivals are announced once, on the tab the person is looking at when it
// shows the card, else as one system notification; never both, and never
// anything of one account once the account moved on.
import { describe, expect, test } from "bun:test";
import {
  type AnnouncerPorts,
  type Arrival,
  CARD_THREADS,
  type CardPayload,
  createAccessRevs,
  createAnnouncer,
  dispatchNotification,
  GATHER_MS,
  GROUPED_NOTIFICATION_ID,
  type NotifyPorts,
  notificationFor,
} from "./arrivals";

const arrival = (n: number, over: Partial<Arrival> = {}): Arrival => ({
  spaceId: "s_aaaaaaaaaaaaaaaaaaaa",
  interactionId: `00000000-0000-4000-8000-${String(n % 1000).padStart(12, "0")}`,
  kind: "comment",
  title: "Maya replied",
  body: `message ${n}`,
  msgId: `m${n}`,
  rev: 0,
  ...over,
});

function rig(
  opts: {
    tab?: number | null;
    answer?: { handled: boolean } | null;
    notifies?: boolean;
    /** Runs while the looked-at tab is being found (an account change, say). */
    duringLookup?: () => void;
  } = {},
) {
  const timers: Array<() => void> = [];
  const store: { generation: number; keys: string[] } = { generation: 1, keys: [] };
  let generation = 1;
  const revs: Record<string, number> = {};
  const asked: Array<{ tabId: number; payload: CardPayload }> = [];
  const notified: Arrival[][] = [];
  const ports: AnnouncerPorts = {
    announced: async (g) => (store.generation === g ? store.keys : []),
    remember: async (keys, g) => {
      if (g !== generation) throw new Error("remembered under another account");
      store.generation = g;
      store.keys = keys;
    },
    lookedAt: async () => {
      opts.duringLookup?.();
      return opts.tab === null ? null : { tabId: opts.tab ?? 7 };
    },
    askTab: async (tabId, payload) => {
      asked.push({ tabId, payload });
      return opts.answer === undefined ? { handled: true } : opts.answer;
    },
    notify: async (items) => {
      notified.push(items);
      return opts.notifies ?? true;
    },
    generation: () => generation,
    revs: async () => ({ ...revs }),
    setTimer: (fn, ms) => {
      expect(ms).toBe(GATHER_MS);
      timers.push(fn);
      return timers.length;
    },
  };
  const a = createAnnouncer(ports);
  const tick = async () => {
    for (const fn of timers.splice(0)) fn();
    await a.idle();
  };
  return {
    a,
    tick,
    asked,
    notified,
    store,
    setGeneration: (g: number) => {
      generation = g;
    },
    /** The space's access changed (a guest lost a thread, say). */
    accessChanged: (spaceId: string) => {
      revs[spaceId] = (revs[spaceId] ?? 0) + 1;
    },
  };
}

describe("a reaction and a reply in one thread", () => {
  const reply = arrival(1, { msgId: "m5", eventId: "thread-reply#9", because: "thread-reply" });
  const reaction = arrival(1, {
    msgId: "m2",
    eventId: "reaction:m2:👍:abc",
    because: "reaction",
    title: "Bea reacted with 👍",
  });

  test("the reply stands for its thread whichever came last; a reaction alone stands for its own", async () => {
    const r = rig();
    r.a.push(reply, 1);
    r.a.push(reaction, 1);
    r.a.push(arrival(2, { because: "reaction", eventId: "reaction:m1:🎉:def" }), 1);
    await r.tick();
    const sent = r.asked[0]?.payload;
    expect(sent?.items.map((i) => [i.interactionId, i.because])).toEqual([
      [arrival(1).interactionId, "thread-reply"],
      [arrival(2).interactionId, "reaction"],
    ]);
    // "and N more" counts threads: two.
    expect(sent?.threads).toBe(2);
    // Every arrival the card stood for is recorded, the reply's key among them.
    expect(r.store.keys.map((k) => k.split("/").at(-1))).toEqual([
      "thread-reply#9",
      "reaction:m2:👍:abc",
      "reaction:m1:🎉:def",
    ]);
  });

  test("not handled by the tab: nothing is recorded, and the notification says the reply", async () => {
    const r = rig({ answer: { handled: false }, notifies: false });
    r.a.push(reply, 1);
    r.a.push(reaction, 1);
    await r.tick();
    expect(r.store.keys).toEqual([]);
    const n = notificationFor([reply, reaction], { multiSpace: false, spaceName: () => "Acme" });
    expect(n?.title).toBe("Maya replied");
    expect(n?.message).toBe("message 1");
  });
});

describe("arrivals", () => {
  test("the looked-at tab shows it, under the account it belongs to, and nothing else is told", async () => {
    const r = rig();
    r.a.push(arrival(1), 1);
    await r.tick();
    expect(r.asked).toHaveLength(1);
    expect(r.asked[0]?.tabId).toBe(7);
    expect(r.asked[0]?.payload.generation).toBe(1);
    expect(r.notified).toEqual([]);
  });

  test("each arrival is announced once, however often it comes", async () => {
    const r = rig();
    r.a.push(arrival(1), 1);
    await r.tick();
    r.a.push(arrival(1), 1);
    await r.tick();
    expect(r.asked).toHaveLength(1);
    expect(r.notified).toEqual([]);
  });

  test("with no focused window, a system notification instead", async () => {
    const r = rig({ tab: null });
    r.a.push(arrival(1), 1);
    await r.tick();
    expect(r.asked).toEqual([]);
    expect(r.notified).toHaveLength(1);
  });

  test("a tab that cannot show it (no answer, or not handled) gets a notification, never both", async () => {
    for (const answer of [null, { handled: false }]) {
      const r = rig({ answer });
      r.a.push(arrival(1), 1);
      await r.tick();
      expect(r.asked).toHaveLength(1);
      expect(r.notified).toHaveLength(1);
    }
  });

  test("several arriving together are one card: the newest of each thread and how many", async () => {
    const r = rig();
    r.a.push(arrival(1), 1);
    r.a.push(arrival(2), 1);
    r.a.push(arrival(1001, { interactionId: arrival(1).interactionId, msgId: "m9" }), 1);
    await r.tick();
    expect(r.asked).toHaveLength(1);
    const payload = r.asked[0]?.payload;
    expect(payload?.threads).toBe(2);
    expect(payload?.items.map((i) => i.msgId)).toEqual(["m2", "m9"]);
  });

  test("more threads than a card message carries: the newest ones, and the count of all", async () => {
    const r = rig();
    for (let i = 1; i <= CARD_THREADS + 10; i++) r.a.push(arrival(i), 1);
    await r.tick();
    const payload = r.asked[0]?.payload;
    expect(payload?.items).toHaveLength(CARD_THREADS);
    expect(payload?.threads).toBe(CARD_THREADS + 10);
    expect(payload?.items.at(-1)?.msgId).toBe(`m${CARD_THREADS + 10}`);
  });

  test("an arrival from an account that is no longer signed in is dropped", async () => {
    const r = rig();
    r.a.push(arrival(1), 1);
    r.setGeneration(2);
    await r.tick();
    expect(r.asked).toEqual([]);
    expect(r.notified).toEqual([]);
  });

  test("the account changing while the looked-at tab is found: nothing reaches a tab or the tray, nothing is recorded", async () => {
    let r: ReturnType<typeof rig> | null = null;
    r = rig({ duringLookup: () => r?.setGeneration(2) });
    r.a.push(arrival(1), 1);
    await r.tick();
    expect(r.asked).toEqual([]);
    expect(r.notified).toEqual([]);
    expect(r.store.keys).toEqual([]);
  });

  test("access changing in the space while the looked-at tab is found: nothing reaches a tab or the tray", async () => {
    let r: ReturnType<typeof rig> | null = null;
    r = rig({ duringLookup: () => r?.accessChanged("s_aaaaaaaaaaaaaaaaaaaa") });
    r.a.push(arrival(1), 1);
    await r.tick();
    expect(r.asked).toEqual([]);
    expect(r.notified).toEqual([]);
    expect(r.store.keys).toEqual([]);
  });

  test("the card message carries each space's revision it was checked against", async () => {
    const r = rig();
    r.a.push(arrival(1), 1);
    await r.tick();
    expect(r.asked[0]?.payload.revs).toEqual({ s_aaaaaaaaaaaaaaaaaaaa: 0 });
  });

  test("an arrival with no message (an Edit ready to verify) is announced once too, by its event", async () => {
    const r = rig();
    const { msgId: _m, ...verify } = arrival(1, {
      because: "verify",
      eventId: "verify@4:verifying",
    });
    r.a.push(verify, 1);
    await r.tick();
    r.a.push(verify, 1);
    await r.tick();
    expect(r.asked).toHaveLength(1);
  });

  test("nothing is recorded as announced until it was: a notification that failed leaves it to come again", async () => {
    const r = rig({ tab: null, notifies: false });
    r.a.push(arrival(1), 1);
    await r.tick();
    expect(r.store.keys).toEqual([]);
    r.a.push(arrival(1), 1);
    await r.tick();
    expect(r.notified).toHaveLength(2);
  });
});

describe("the system notification", () => {
  const where = { multiSpace: false, spaceName: () => "Acme" };

  test("one thread opens that thread", () => {
    const n = notificationFor([arrival(1, { url: "https://acme.example/pricing" })], where);
    expect(n?.title).toBe("Maya replied");
    expect(n?.message).toBe("message 1");
    expect(n?.contextMessage).toBe("acme.example/pricing");
    expect(n?.target).toEqual({
      spaceId: "s_aaaaaaaaaaaaaaaaaaaa",
      interactionId: arrival(1).interactionId,
      url: "https://acme.example/pricing",
    });
  });

  test("a reaction says who and what; a message with no text to quote opens the thread", () => {
    const quoted = notificationFor(
      [
        arrival(1, {
          because: "reaction",
          title: "Bea reacted with 👍",
          body: "Monthly reads better.\nmore",
        }),
      ],
      where,
    );
    expect(quoted?.title).toBe("Bea reacted with 👍");
    expect(quoted?.message).toBe("Monthly reads better.");
    const bare = notificationFor(
      [arrival(1, { because: "reaction", title: "Bea reacted with 👍", body: "" })],
      where,
    );
    expect(bare?.message).toBe("Open the thread in Onlay.");
    expect(bare?.target).toMatchObject({ interactionId: arrival(1).interactionId });
  });

  test("several threads open the Inbox", () => {
    const n = notificationFor([arrival(1), arrival(2)], where);
    expect(n?.id).toBe(GROUPED_NOTIFICATION_ID);
    expect(n?.title).toBe("2 items need you in Onlay");
    expect(n?.message).toBe("Open your Inbox to see what's new.");
    expect(n?.target).toEqual({ inbox: true });
  });
});

describe("the system notification's hand-off", () => {
  const where = { multiSpace: false, spaceName: () => "Acme" };
  function ports(over: Partial<NotifyPorts> = {}) {
    const stored = new Map<string, unknown>();
    const created: string[] = [];
    let revs: Record<string, number> = {};
    const p: NotifyPorts = {
      generation: () => 1,
      revs: async () => revs,
      storeTarget: async (key, value) => {
        stored.set(key, value);
      },
      dropTarget: async (key) => {
        stored.delete(key);
      },
      create: async (id) => {
        created.push(id);
      },
      ...over,
    };
    return {
      p,
      stored,
      created,
      setRevs: (r: Record<string, number>) => {
        revs = r;
      },
    };
  }

  test("shown, with its click target kept for the account", async () => {
    const r = ports();
    expect(await dispatchNotification([arrival(1)], 1, where, r.p)).toBe(true);
    expect(r.created).toHaveLength(1);
    expect([...r.stored.values()][0]).toMatchObject({ generation: 1 });
  });

  test("access revoked while the click target was written: not shown, no target left behind", async () => {
    let r: ReturnType<typeof ports> | null = null;
    r = ports({
      storeTarget: async (key, value) => {
        r?.stored.set(key, value);
        r?.setRevs({ s_aaaaaaaaaaaaaaaaaaaa: 1 });
      },
    });
    expect(await dispatchNotification([arrival(1)], 1, where, r.p)).toBe(false);
    expect(r.created).toEqual([]);
    expect(r.stored.size).toBe(0);
  });

  test("the account changing while the click target was written: not shown, no target left behind", async () => {
    let generation = 1;
    let r: ReturnType<typeof ports> | null = null;
    r = ports({
      generation: () => generation,
      storeTarget: async (key, value) => {
        r?.stored.set(key, value);
        generation = 2;
      },
    });
    expect(await dispatchNotification([arrival(1)], 1, where, r.p)).toBe(false);
    expect(r.created).toEqual([]);
    expect(r.stored.size).toBe(0);
  });

  test("a notification the system refuses leaves no target behind", async () => {
    const r = ports({
      create: async () => {
        throw new Error("refused");
      },
    });
    expect(await dispatchNotification([arrival(1)], 1, where, r.p)).toBe(false);
    expect(r.stored.size).toBe(0);
  });
});

describe("a space's access revision", () => {
  test("a revocation moves it, so what was queued for that space goes nowhere", async () => {
    let saved: Record<string, number> = {};
    const revs = createAccessRevs({
      get: async () => saved,
      set: async (r) => {
        saved = r;
      },
    });
    expect(await revs.bump("s_aaaaaaaaaaaaaaaaaaaa")).toBe(1);
    expect(await revs.bump("s_aaaaaaaaaaaaaaaaaaaa")).toBe(2);
    expect(await revs.all()).toEqual({ s_aaaaaaaaaaaaaaaaaaaa: 2 });
    // Two at once never lose one.
    await Promise.all([revs.bump("b"), revs.bump("b")]);
    expect((await revs.all()).b).toBe(2);
  });

  test("a read waits for a raise already on its way", async () => {
    let saved: Record<string, number> = {};
    let release: () => void = () => {};
    const held = new Promise<void>((r) => {
      release = r;
    });
    const revs = createAccessRevs({
      get: async () => saved,
      set: async (r) => {
        await held;
        saved = r;
      },
    });
    const raised = revs.bump("a");
    const read = revs.all();
    release();
    await raised;
    expect(await read).toEqual({ a: 1 });
  });
});

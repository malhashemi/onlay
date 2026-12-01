// Arrivals are announced once, on the tab the person is looking at when it
// shows the card, else as one system notification; never both.
import { describe, expect, test } from "bun:test";
import {
  type AnnouncerPorts,
  type Arrival,
  createAnnouncer,
  GATHER_MS,
  threadCount,
} from "./arrivals";

const arrival = (n: number, over: Partial<Arrival> = {}): Arrival => ({
  spaceId: "s_aaaaaaaaaaaaaaaaaaaa",
  interactionId: `00000000-0000-4000-8000-00000000000${n % 10}`,
  kind: "comment",
  title: "Maya replied",
  body: `message ${n}`,
  msgId: `m${n}`,
  ...over,
});

function rig(opts: { tab?: number | null; answer?: { handled: boolean } | null } = {}) {
  const timers: Array<() => void> = [];
  let announced: string[] = [];
  let generation = 1;
  const asked: Array<{ tabId: number; items: Arrival[] }> = [];
  const notified: Arrival[][] = [];
  const ports: AnnouncerPorts = {
    announced: async () => announced,
    remember: async (keys) => {
      announced = keys;
    },
    lookedAt: async () => (opts.tab === null ? null : { tabId: opts.tab ?? 7 }),
    askTab: async (tabId, items) => {
      asked.push({ tabId, items });
      return opts.answer === undefined ? { handled: true } : opts.answer;
    },
    notify: async (items) => {
      notified.push(items);
    },
    generation: () => generation,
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
    setGeneration: (g: number) => {
      generation = g;
    },
  };
}

describe("arrivals", () => {
  test("the looked-at tab shows it, and nothing else is told", async () => {
    const r = rig();
    r.a.push(arrival(1), 1);
    await r.tick();
    expect(r.asked).toHaveLength(1);
    expect(r.asked[0]?.tabId).toBe(7);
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

  test("several arriving together are one card (or one notification)", async () => {
    const r = rig();
    r.a.push(arrival(1), 1);
    r.a.push(arrival(2), 1);
    r.a.push(arrival(3), 1);
    await r.tick();
    expect(r.asked).toHaveLength(1);
    expect(r.asked[0]?.items.map((i) => i.msgId)).toEqual(["m1", "m2", "m3"]);
    expect(threadCount(r.asked[0]?.items ?? [])).toBe(3);
  });

  test("an arrival from an account that is no longer signed in is dropped", async () => {
    const r = rig();
    r.a.push(arrival(1), 1);
    r.setGeneration(2);
    await r.tick();
    expect(r.asked).toEqual([]);
    expect(r.notified).toEqual([]);
  });
});

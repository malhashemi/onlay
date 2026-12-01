// What an open thread marks seen: only what it shows, and only once the space
// took it (a failed write is tried again).
import { describe, expect, test } from "bun:test";
import { createSeenTracker, newestShown, splitArrivals } from "./seen-mark";

function rig(results: boolean[]) {
  const sent: string[] = [];
  const pending: Array<(ok: boolean) => void> = [];
  const t = createSeenTracker({
    send: (_space, id, upTo) => {
      sent.push(`${id}@${upTo}`);
      return new Promise<boolean>((resolve) => {
        pending.push(resolve);
        const r = results.shift();
        if (r !== undefined) resolve(r);
      });
    },
  });
  return { t, sent, pending };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("the seen mark of an open thread", () => {
  test("opening counts as seen; a newer message shown marks it once", async () => {
    const r = rig([true]);
    r.t.opened("a");
    r.t.showing({ id: "a", spaceId: "s", shown: 3 });
    expect(r.sent).toEqual([]);
    r.t.showing({ id: "a", spaceId: "s", shown: 4 });
    await flush();
    r.t.showing({ id: "a", spaceId: "s", shown: 4 });
    expect(r.sent).toEqual(["a@m4"]);
  });

  test("a write that failed is tried again at the next showing", async () => {
    const r = rig([false, true]);
    r.t.showing({ id: "a", spaceId: "s", shown: 3 });
    r.t.showing({ id: "a", spaceId: "s", shown: 4 });
    await flush();
    r.t.showing({ id: "a", spaceId: "s", shown: 4 });
    await flush();
    r.t.showing({ id: "a", spaceId: "s", shown: 4 });
    expect(r.sent).toEqual(["a@m4", "a@m4"]);
  });

  test("one on its way is not sent again; another account's completion changes nothing", async () => {
    const r = rig([]);
    r.t.showing({ id: "a", spaceId: "s", shown: 3 });
    r.t.showing({ id: "a", spaceId: "s", shown: 4 });
    r.t.showing({ id: "a", spaceId: "s", shown: 4 });
    expect(r.sent).toEqual(["a@m4"]);
    r.t.forget();
    r.pending[0]?.(true);
    await flush();
    // Forgotten: the next showing starts afresh (counted by its own open).
    r.t.showing({ id: "a", spaceId: "s", shown: 5 });
    expect(r.sent).toEqual(["a@m4"]);
  });

  test("the newest shown message, system notes aside", () => {
    expect(newestShown([{ msgId: "m1" }, { msgId: "m3" }, { msgId: "m4", system: true }])).toBe(3);
  });
});

describe("an arrival on the looked-at tab", () => {
  test("seen only when its open thread already shows that message; announced otherwise", () => {
    const items = [
      { interactionId: "open-shows", msgId: "m5" },
      { interactionId: "open-stale", msgId: "m6" },
      { interactionId: "open-loading", msgId: "m2" },
      { interactionId: "closed", msgId: "m1" },
    ];
    const shown: Record<string, Array<{ msgId: string }> | null> = {
      "open-shows": [{ msgId: "m4" }, { msgId: "m5" }],
      "open-stale": [{ msgId: "m5" }],
      "open-loading": [],
    };
    const r = splitArrivals(items, (id) => shown[id] ?? null);
    expect(r.seen.map((i) => i.interactionId)).toEqual(["open-shows"]);
    expect(r.announce.map((i) => i.interactionId)).toEqual([
      "open-stale",
      "open-loading",
      "closed",
    ]);
  });
});

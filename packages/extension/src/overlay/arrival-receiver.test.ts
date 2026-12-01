// The looked-at tab shows an arrival only for its own account and access,
// before the deadline, and says it handled one only when the card is up.
import { describe, expect, test } from "bun:test";
import type { ArrivalBatch } from "./arrival-card";
import { type ArrivalReceiverDeps, receiveArrival } from "./arrival-receiver";

const item = (id: string, msgId: string) => ({
  spaceId: "s1",
  interactionId: id,
  kind: "comment",
  title: "Maya replied",
  body: "hi",
  msgId,
});

function rig(over: Partial<ArrivalReceiverDeps> = {}) {
  let clock = 1000;
  const shown: ArrivalBatch[] = [];
  const seen: string[] = [];
  const deps: ArrivalReceiverDeps = {
    ready: () => true,
    generation: () => 3,
    accessRev: () => 2,
    shownThread: () => null,
    markSeen: async (i) => {
      seen.push(`${i.interactionId}@${i.msgId}`);
      return true;
    },
    show: (b) => {
      shown.push(b);
      return true;
    },
    now: () => clock,
    ...over,
  };
  const msg = (extra: Record<string, unknown> = {}) => ({
    generation: 3,
    deadline: 2000,
    revs: { s1: 2 },
    threads: 2,
    items: [item("a", "m2"), item("b", "m5")],
    ...extra,
  });
  return {
    deps,
    msg,
    shown,
    seen,
    tick: (ms: number) => {
      clock += ms;
    },
  };
}

describe("an arrival on the looked-at tab", () => {
  test("shows one card: the newest and how many more", async () => {
    const r = rig();
    expect(await receiveArrival(r.msg(), r.deps)).toEqual({ handled: true });
    expect(r.shown).toHaveLength(1);
    expect(r.shown[0]?.newest.interactionId).toBe("b");
    expect(r.shown[0]?.more).toBe(1);
  });

  test("another account's arrival is never shown", async () => {
    const r = rig({ generation: () => 4 });
    expect(await receiveArrival(r.msg(), r.deps)).toEqual({ handled: false });
    expect(r.shown).toEqual([]);
  });

  test("an arrival from a space whose access changed since is never shown", async () => {
    const r = rig({ accessRev: () => 3 });
    expect(await receiveArrival(r.msg(), r.deps)).toEqual({ handled: false });
    expect(r.shown).toEqual([]);
  });

  test("after the deadline nothing is painted (the system notification comes instead)", async () => {
    const r = rig();
    r.tick(1500);
    expect(await receiveArrival(r.msg(), r.deps)).toEqual({ handled: false });
    expect(r.shown).toEqual([]);
  });

  test("a deadline passed while seen marks were written: nothing is painted", async () => {
    let r: ReturnType<typeof rig> | null = null;
    r = rig({
      shownThread: (id) => (id === "a" ? [{ msgId: "m2" }] : null),
      markSeen: async () => {
        r?.tick(5000);
        return true;
      },
    });
    expect(await receiveArrival(r.msg(), r.deps)).toEqual({ handled: false });
    expect(r.shown).toEqual([]);
  });

  test("a hidden or unmounted overlay, or a card that did not go up, is not handled", async () => {
    expect(await receiveArrival(rig().msg(), rig({ ready: () => false }).deps)).toEqual({
      handled: false,
    });
    const r = rig({ show: () => false });
    expect(await receiveArrival(r.msg(), r.deps)).toEqual({ handled: false });
  });

  test("an open thread that shows the message is marked seen through it, not announced", async () => {
    const r = rig({
      shownThread: (id) => (id === "b" ? [{ msgId: "m4" }, { msgId: "m5" }] : null),
    });
    await receiveArrival(r.msg(), r.deps);
    expect(r.seen).toEqual(["b@m5"]);
    expect(r.shown[0]?.newest.interactionId).toBe("a");
    expect(r.shown[0]?.more).toBe(0);
  });

  test("an open thread still loading or showing an older copy is announced, never marked", async () => {
    const r = rig({ shownThread: (id) => (id === "b" ? [{ msgId: "m4" }] : null) });
    await receiveArrival(r.msg(), r.deps);
    expect(r.seen).toEqual([]);
    expect(r.shown[0]?.newest.interactionId).toBe("b");
  });

  test("a seen mark that failed keeps the arrival: it is announced", async () => {
    const r = rig({
      shownThread: () => [{ msgId: "m2" }, { msgId: "m5" }],
      markSeen: async () => false,
    });
    expect(await receiveArrival(r.msg(), r.deps)).toEqual({ handled: true });
    expect(r.shown[0]?.newest.interactionId).toBe("b");
  });

  test("an older arrival whose seen mark failed does not become the card's newest", async () => {
    const r = rig({
      shownThread: (id) => (id === "a" ? [{ msgId: "m2" }] : null),
      markSeen: async () => false,
    });
    expect(await receiveArrival(r.msg(), r.deps)).toEqual({ handled: true });
    expect(r.shown[0]?.newest.interactionId).toBe("b");
    expect(r.shown[0]?.more).toBe(1);
  });

  test("access that changed while seen marks were written: that space's arrival is not shown", async () => {
    let rev = 2;
    const r = rig({
      accessRev: () => rev,
      shownThread: (id) => (id === "a" ? [{ msgId: "m2" }] : null),
      markSeen: async () => {
        rev = 3;
        return true;
      },
    });
    expect(await receiveArrival(r.msg(), r.deps)).toEqual({ handled: false });
    expect(r.shown).toEqual([]);
  });

  test("every arrival seen and taken: handled, with no card", async () => {
    const r = rig({ shownThread: () => [{ msgId: "m2" }, { msgId: "m5" }] });
    expect(await receiveArrival(r.msg({ threads: 2 }), r.deps)).toEqual({ handled: true });
    expect(r.shown).toEqual([]);
  });

  test("every arrival it was sent seen, but more threads arrived than it was sent: not handled", async () => {
    const r = rig({ shownThread: () => [{ msgId: "m2" }, { msgId: "m5" }] });
    expect(await receiveArrival(r.msg({ threads: 3 }), r.deps)).toEqual({ handled: false });
    expect(r.shown).toEqual([]);
  });
});

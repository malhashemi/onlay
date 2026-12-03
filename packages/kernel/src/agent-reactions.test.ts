import { describe, expect, test } from "bun:test";
import { LIMITS } from "@onlay/protocol";
import { needsActor, needsYouReason } from "./attention";
import {
  addMessage,
  createInteraction,
  encodeInteractionEntry,
  type InteractionJournalEntry,
  type InteractionState,
  react,
  replayInteractions,
  requestAgentWork,
  shareWith,
  takeAgentWork,
} from "./interaction";

/**
 * An agent's reaction is its own act, kept apart from its person's: it says
 * "seen", never "done", and pays none of the person's debts.
 */

const T0 = 1_750_000_000_000;
const MAX = 500;
const URL_ = "http://127.0.0.1:8125/p";

function comment(): InteractionState {
  const r = createInteraction(
    {
      id: "c1",
      kind: "comment",
      url: URL_,
      expectUrlPrefix: URL_,
      anchor: { level: "page" },
      authorId: "maya",
      body: { text: "@sara look", tokens: [{ t: "actor", actorId: "sara" }] },
      followFrom: 0,
    },
    T0,
  );
  if (!r.ok) throw new Error("create");
  return r.state;
}

function say(s: InteractionState, authorId: string, text = "hi"): InteractionState {
  const r = addMessage(s, { authorId, body: { text } }, MAX, T0 + s.thread.length);
  if (!r.added) throw new Error("add");
  return r.state;
}

describe("an agent's reaction", () => {
  test("is kept apart from its person's: both may hold the same emoji", () => {
    let s = comment();
    s = react(s, { msgId: "m1", actorId: "sara", emoji: "👀", on: true, agent: true }, T0 + 1);
    expect(s.thread[0]?.agentReactions?.["👀"]).toEqual(["sara"]);
    expect(s.thread[0]?.reactions).toBeUndefined();
    s = react(s, { msgId: "m1", actorId: "sara", emoji: "👀", on: true }, T0 + 2);
    expect(s.thread[0]?.reactions?.["👀"]).toEqual(["sara"]);
    expect(s.thread[0]?.agentReactions?.["👀"]).toEqual(["sara"]);
    // A repeat changes nothing; turning the agent's off leaves the person's.
    const again = react(
      s,
      { msgId: "m1", actorId: "sara", emoji: "👀", on: true, agent: true },
      T0 + 3,
    );
    expect(again).toBe(s);
    s = react(s, { msgId: "m1", actorId: "sara", emoji: "👀", on: false, agent: true }, T0 + 4);
    expect(s.thread[0]?.agentReactions).toBeUndefined();
    expect(s.thread[0]?.reactions?.["👀"]).toEqual(["sara"]);
  });

  test("pays none of the person's debts: a share, a mention, a new reply", () => {
    let s = shareWith(say(comment(), "maya", "more"), "sara");
    expect(needsActor(s, "sara")).toBe("shared");
    s = react(s, { msgId: "m2", actorId: "sara", emoji: "👀", on: true, agent: true }, T0 + 5);
    expect(s.shareUnseen).toEqual(["sara"]);
    expect(needsActor(s, "sara")).toBe("shared");
    // Without the share: the mention still needs Sara.
    let t = say(comment(), "maya", "more");
    t = react(t, { msgId: "m2", actorId: "sara", emoji: "👀", on: true, agent: true }, T0 + 5);
    expect(needsYouReason(t, "sara", T0 + 6)).toBe("mentioned");
    // Her own reaction is her act.
    t = react(t, { msgId: "m2", actorId: "sara", emoji: "👍", on: true }, T0 + 7);
    expect(needsYouReason(t, "sara", T0 + 8)).not.toBe("thread-reply");
  });

  test("says seen, not done: agent work stays as it was, and the holder's lease renews", () => {
    let s = comment();
    s = requestAgentWork(s, "maya", T0 + 1).state;
    const taken = takeAgentWork(s, { personId: "maya" }, T0 + 2);
    if (!taken.taken) throw new Error("take");
    s = taken.state;
    const later = T0 + 60_000;
    s = react(s, { msgId: "m1", actorId: "maya", emoji: "👀", on: true, agent: true }, later);
    expect(s.agentWork?.status).toBe("taken");
    expect(s.agentWork?.leaseUntil).toBe(later + LIMITS.AGENT_LEASE_MS);
    // Pending stays pending.
    let p = requestAgentWork(comment(), "maya", T0 + 1).state;
    p = react(p, { msgId: "m1", actorId: "maya", emoji: "👀", on: true, agent: true }, T0 + 3);
    expect(p.agentWork?.status).toBe("pending");
  });

  test("replays as it happened; an old journal without the mark replays as a person's", () => {
    const create: InteractionJournalEntry = {
      k: "int-create",
      ts: T0,
      id: "c1",
      kind: "comment",
      url: URL_,
      expectUrlPrefix: URL_,
      anchor: { level: "page" },
      authorId: "maya",
      body: { text: "root" },
      followFrom: 0,
    };
    const agentOne: InteractionJournalEntry = {
      k: "int-react",
      ts: T0 + 1,
      id: "c1",
      msgId: "m1",
      actorId: "sara",
      emoji: "👀",
      on: true,
      agent: true,
    };
    const old = {
      k: "int-react",
      ts: T0 + 2,
      id: "c1",
      msgId: "m1",
      actorId: "sara",
      emoji: "👍",
      on: true,
    } as InteractionJournalEntry;
    const lines = [create, agentOne, old].map((e) => encodeInteractionEntry(e));
    const s = replayInteractions(lines, MAX).get("c1");
    expect(s?.thread[0]?.agentReactions).toEqual({ "👀": ["sara"] });
    expect(s?.thread[0]?.reactions).toEqual({ "👍": ["sara"] });
  });
});

import { describe, expect, test } from "bun:test";
import { computeAttention, needsActor } from "./attention";
import {
  addMessage,
  createInteraction,
  editMessage,
  encodeInteractionEntry,
  follows,
  type InteractionJournalEntry,
  type InteractionState,
  markSeen,
  react,
  replayInteractions,
  setChangeState,
  setFollowing,
  shareWith,
} from "./interaction";

const T0 = 1_750_000_000_000;
const MAX = 500;
const URL_ = "http://127.0.0.1:8125/p";
const mention = (id: string) => ({ t: "actor" as const, actorId: id });

function comment(authorId = "maya", tokens: string[] = []): InteractionState {
  const r = createInteraction(
    {
      id: "c1",
      kind: "comment",
      url: URL_,
      expectUrlPrefix: URL_,
      anchor: { level: "page" },
      authorId,
      body: { text: "root", ...(tokens.length ? { tokens: tokens.map(mention) } : {}) },
    },
    T0,
  );
  if (!r.ok) throw new Error("create");
  return r.state;
}

function say(
  s: InteractionState,
  authorId: string,
  text = "hi",
  extra: { tokens?: string[]; agent?: boolean } = {},
): InteractionState {
  const r = addMessage(
    s,
    {
      authorId,
      body: { text, ...(extra.tokens ? { tokens: extra.tokens.map(mention) } : {}) },
      ...(extra.agent ? { agent: true } : {}),
    },
    MAX,
    T0 + s.thread.length,
  );
  if (!r.added) throw new Error("add");
  return r.state;
}

/** The tester's thread: Maya starts it tagging Daniel; Daniel answers; Sara answers untagged. */
function tested(): InteractionState {
  let s = comment("maya", ["daniel"]);
  s = say(s, "daniel", "answer");
  s = say(s, "sara", "me too");
  return s;
}

describe("following a thread", () => {
  test("everyone who took part follows: the starter, the mentioned, every writer", () => {
    const s = tested();
    expect(follows(s, "maya")).toBe(true);
    expect(follows(s, "daniel")).toBe(true);
    expect(follows(s, "sara")).toBe(true);
    expect(follows(s, "omar")).toBe(false);
  });

  test("a new message reaches every follower but its writer, as a new reply", () => {
    const s = say(tested(), "maya", "one more");
    expect(needsActor(s, "daniel")).toBe("thread-reply");
    expect(needsActor(s, "sara")).toBe("thread-reply");
    expect(needsActor(s, "maya")).toBeNull();
    expect(needsActor(s, "omar")).toBeNull();
  });

  test("an Edit's followers hear its new messages too", () => {
    const r = createInteraction(
      {
        id: "e1",
        kind: "change",
        url: URL_,
        expectUrlPrefix: URL_,
        anchor: { level: "page" },
        authorId: "maya",
        change: { intent: "warmer" },
      },
      T0,
    );
    if (!r.ok) throw new Error("create");
    let s = say(r.state, "sara", "looks off");
    expect(needsActor(s, "maya")).toBe("thread-reply");
    s = say(s, "maya", "agreed");
    expect(needsActor(s, "sara")).toBe("thread-reply");
    expect(needsActor(s, "maya")).toBeNull();
  });

  test("an Edit waiting for verify keeps verify ahead of a new reply", () => {
    const r = createInteraction(
      {
        id: "e2",
        kind: "change",
        url: URL_,
        expectUrlPrefix: URL_,
        anchor: { level: "page" },
        authorId: "maya",
        change: { intent: "warmer" },
      },
      T0,
    );
    if (!r.ok) throw new Error("create");
    let s = setChangeState(r.state, "working", T0 + 1).state;
    s = setChangeState(s, "verifying", T0 + 2).state;
    s = say(s, "sara", "done?");
    expect(needsActor(s, "maya")).toBe("verify");
    // opening does not clear verify
    expect(needsActor(markSeen(s, "maya"), "maya")).toBe("verify");
  });

  test("an Edit mention reaches the person mentioned", () => {
    const r = createInteraction(
      {
        id: "e3",
        kind: "change",
        url: URL_,
        expectUrlPrefix: URL_,
        anchor: { level: "page" },
        authorId: "maya",
        change: { intent: "warmer" },
      },
      T0,
    );
    if (!r.ok) throw new Error("create");
    const s = say(r.state, "maya", "look", { tokens: ["omar"] });
    expect(needsActor(s, "omar")).toBe("mentioned");
  });

  test("a mention stays ahead of a new reply and is not cleared by opening", () => {
    let s = tested();
    s = say(s, "maya", "@daniel again", { tokens: ["daniel"] });
    expect(needsActor(s, "daniel")).toBe("mentioned");
    const seen = markSeen(s, "daniel");
    expect(needsActor(seen, "daniel")).toBe("mentioned");
    // their reply clears it
    expect(needsActor(say(seen, "daniel", "ok"), "daniel")).toBeNull();
  });
});

describe("what clears a new reply", () => {
  test("opening the thread (the seen mark)", () => {
    const s = say(tested(), "maya", "one more");
    const seen = markSeen(s, "sara");
    expect(needsActor(seen, "sara")).toBeNull();
    expect(seen.seenUpTo).toEqual({ sara: s.msgSeq });
    // the next message reaches them again
    expect(needsActor(say(seen, "maya", "and another"), "sara")).toBe("thread-reply");
  });

  test("a seen mark only moves forward, never past the newest message", () => {
    const s = say(tested(), "maya", "one more");
    const a = markSeen(s, "sara", 2);
    expect(needsActor(a, "sara")).toBe("thread-reply");
    expect(markSeen(a, "sara", 1)).toBe(a);
    expect(markSeen(a, "sara", 99).seenUpTo?.sara).toBe(s.msgSeq);
    const all = markSeen(a, "sara");
    expect(markSeen(all, "sara")).toBe(all);
  });

  test("their own reply, or a reaction", () => {
    const s = say(tested(), "maya", "one more");
    expect(needsActor(say(s, "sara", "sure"), "sara")).toBeNull();
    const last = s.thread.at(-1)?.msgId ?? "";
    expect(
      needsActor(react(s, { msgId: last, actorId: "sara", emoji: "👍", on: true }), "sara"),
    ).toBeNull();
  });

  test("a message by the follower's own agent is new for them; their agent never marks it seen", () => {
    let s = tested();
    s = say(s, "sara", "from my agent", { agent: true });
    expect(needsActor(s, "sara")).toBe("thread-reply");
    expect(needsActor(s, "maya")).toBe("thread-reply");
  });
});

describe("stop following", () => {
  test("a person who stopped following hears nothing new, and may follow again", () => {
    let s = tested();
    const off = setFollowing(s, "sara", false);
    expect(off.ok && off.changed).toBe(true);
    s = off.state;
    expect(follows(s, "sara")).toBe(false);
    s = say(s, "maya", "one more");
    expect(needsActor(s, "sara")).toBeNull();
    expect(needsActor(s, "daniel")).toBe("thread-reply");
    const on = setFollowing(s, "sara", true);
    expect(on.ok && on.changed).toBe(true);
    expect(needsActor(on.state, "sara")).toBe("thread-reply");
  });

  test("a repeat changes nothing; someone who never took part cannot follow", () => {
    const s = tested();
    const same = setFollowing(s, "sara", true);
    expect(same.ok && !same.changed && same.state === s).toBe(true);
    expect(setFollowing(s, "omar", false).ok).toBe(false);
  });

  test("a mention always reaches them, and makes them follow again", () => {
    let s = setFollowing(tested(), "sara", false).state;
    s = say(s, "maya", "@sara?", { tokens: ["sara"] });
    expect(needsActor(s, "sara")).toBe("mentioned");
    expect(follows(s, "sara")).toBe(true);
  });

  test("an edit that newly mentions them makes them follow again", () => {
    let s = setFollowing(tested(), "sara", false).state;
    s = say(s, "maya", "hello");
    const e = editMessage(
      s,
      {
        msgId: s.thread.at(-1)?.msgId ?? "",
        actorId: "maya",
        body: { text: "@sara", tokens: [mention("sara")] },
      },
      T0 + 50,
    );
    expect(follows(e.state, "sara")).toBe(true);
  });

  test("writing in it again makes them follow again; their agent writing does not", () => {
    let s = setFollowing(tested(), "sara", false).state;
    s = say(s, "sara", "via agent", { agent: true });
    expect(follows(s, "sara")).toBe(false);
    s = say(s, "sara", "myself");
    expect(follows(s, "sara")).toBe(true);
  });

  test("a guest a share made a participant follows", () => {
    let s = shareWith(tested(), "guest");
    expect(follows(s, "guest")).toBe(true);
    s = markSeen(s, "guest"); // the share debt is its own record
    s = say(s, "maya", "for everyone");
    expect(needsActor(s, "guest")).toBe("shared");
  });
});

describe("attention lists and the journal", () => {
  test("computeAttention lists a follower's new reply in needs-you", () => {
    const s = say(tested(), "maya", "one more");
    const sets = computeAttention([s], "sara", T0 + 100, 1000);
    expect(sets.needsYou.map((r) => r.because)).toEqual(["thread-reply"]);
  });

  test("a followed thread everyone has caught up on stays in each follower's waiting list", () => {
    let s = say(tested(), "maya", "one more");
    s = markSeen(markSeen(s, "daniel"), "sara");
    const sara = computeAttention([s], "sara", T0 + 100, 1000);
    expect(sara.needsYou).toEqual([]);
    expect(sara.waiting.map((r) => r.interaction.id)).toEqual(["c1"]);
    // Stopped following: out of reach, unless it needs them.
    const off = setFollowing(s, "sara", false).state;
    expect(computeAttention([off], "sara", T0 + 100, 1000).waiting).toEqual([]);
  });

  test("seen marks and follow state replay from the journal", () => {
    const entries: InteractionJournalEntry[] = [
      {
        k: "int-create",
        ts: T0,
        id: "c1",
        kind: "comment",
        url: URL_,
        expectUrlPrefix: URL_,
        anchor: { level: "page" },
        authorId: "maya",
        body: { text: "root", tokens: [mention("daniel")] },
      },
      {
        k: "int-msg",
        ts: T0 + 1,
        id: "c1",
        msg: { msgId: "m2", authorId: "daniel", body: { text: "a" }, ts: T0 + 1 },
      },
      {
        k: "int-msg",
        ts: T0 + 2,
        id: "c1",
        msg: { msgId: "m3", authorId: "sara", body: { text: "b" }, ts: T0 + 2 },
      },
      { k: "int-follow", ts: T0 + 3, id: "c1", personId: "sara", following: false },
      {
        k: "int-msg",
        ts: T0 + 4,
        id: "c1",
        msg: { msgId: "m4", authorId: "maya", body: { text: "c" }, ts: T0 + 4 },
      },
      { k: "int-seen", ts: T0 + 5, id: "c1", personId: "daniel", upTo: 4 },
    ];
    const s = replayInteractions(entries.map(encodeInteractionEntry), MAX).get("c1");
    if (!s) throw new Error("replay");
    expect(s.unfollowed).toEqual(["sara"]);
    expect(s.seenUpTo).toEqual({ daniel: 4 });
    expect(needsActor(s, "daniel")).toBeNull();
    expect(needsActor(s, "sara")).toBeNull();
    // and live reducers agree
    let live = comment("maya", ["daniel"]);
    live = say(live, "daniel", "a");
    live = say(live, "sara", "b");
    live = setFollowing(live, "sara", false).state;
    live = say(live, "maya", "c");
    live = markSeen(live, "daniel", 4);
    expect(live.unfollowed).toEqual(s.unfollowed);
    expect(live.seenUpTo).toEqual(s.seenUpTo);
  });
});

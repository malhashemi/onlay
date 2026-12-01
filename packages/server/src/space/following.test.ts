import { describe, expect, test } from "bun:test";
import {
  ADA,
  BEA,
  framesOf,
  GUS,
  guest,
  type Json,
  makeHarness,
  member,
  PAGE,
} from "./testing/harness";

/**
 * Following a thread: everyone who took part hears its new messages (a
 * `notify` frame and needs-you `thread-reply`), until they open it, reply or
 * react; each person may stop following. What one person saw or follows is
 * theirs alone: never broadcast, never an agent's to set.
 */

const mention = (id: string) => ({ t: "actor", actorId: id });

/** Ada starts a Comment tagging Bea; Bea answers; Gus (a member) answers untagged. */
async function seed() {
  const h = makeHarness();
  const made = await h.request(member(ADA), "POST", "/interaction", {
    kind: "comment",
    url: PAGE,
    anchor: { level: "element", selector: "main > h1", snippet: "Pricing" },
    body: { text: "@Bea look", tokens: [mention(BEA)] },
  });
  const id = made.body.interactionId as string;
  await say(h, BEA, id, "on it");
  await say(h, GUS, id, "me too");
  return { h, id };
}

async function say(
  h: ReturnType<typeof makeHarness>,
  who: string,
  id: string,
  text: string,
  extra: { tokens?: Json[]; agent?: boolean } = {},
) {
  const r = await h.request(
    member(who, extra.agent ? "agent" : "full"),
    "POST",
    `/interaction/${id}/reply`,
    { body: { text, ...(extra.tokens ? { tokens: extra.tokens } : {}) } },
  );
  expect(r.status).toBe(200);
  return r.body.msgId as string;
}

async function needsYou(h: ReturnType<typeof makeHarness>, who: string) {
  const r = await h.request(member(who), "GET", "/attention");
  return (r.body.needsYou as Json[]).map((row) => row.because);
}

describe("a new message reaches everyone who follows the thread", () => {
  test("the tagged person and an untagged writer each get a notify frame, never its writer", async () => {
    const { h, id } = await seed();
    const ada = h.connect(member(ADA));
    const bea = h.connect(member(BEA));
    const gus = h.connect(member(GUS));
    const msgId = await say(h, ADA, id, "one more\nsecond line");
    for (const s of [bea, gus]) {
      expect(framesOf(s, "notify")).toEqual([
        expect.objectContaining({
          interactionId: id,
          because: "thread-reply",
          msgId,
          fromActorId: ADA,
          title: "Ada replied",
          body: "one more\nsecond line",
          url: PAGE,
        }),
      ]);
    }
    expect(framesOf(ada, "notify")).toEqual([]);
    expect(await needsYou(h, BEA)).toEqual(["thread-reply"]);
    expect(await needsYou(h, GUS)).toEqual(["thread-reply"]);
  });

  test("a mention says so, and reaches someone who never took part", async () => {
    const { h, id } = await seed();
    const ada = h.connect(member(ADA));
    await say(h, BEA, id, "@Ada?", { tokens: [mention(ADA)] });
    expect(framesOf(ada, "notify")).toEqual([
      expect.objectContaining({ because: "mentioned", title: "Bea mentioned you" }),
    ]);
  });

  test("a message by the follower's own agent reaches them, marked agent", async () => {
    const { h, id } = await seed();
    const gus = h.connect(member(GUS));
    await say(h, GUS, id, "from Gus's agent", { agent: true });
    expect(framesOf(gus, "notify")).toEqual([
      expect.objectContaining({ fromActorId: GUS, agent: true, because: "thread-reply" }),
    ]);
  });
});

describe("seeing the thread", () => {
  test("the person's own by-id read clears a new reply; a peek does not; only they hear of it", async () => {
    const { h, id } = await seed();
    await say(h, ADA, id, "one more");
    const gus = h.connect(member(GUS));
    const peek = await h.request(member(BEA), "GET", `/interaction/${id}?peek=1`);
    expect(peek.status).toBe(200);
    expect(await needsYou(h, BEA)).toEqual(["thread-reply"]);
    const read = await h.request(member(BEA), "GET", `/interaction/${id}`);
    expect(read.body).toMatchObject({ ok: true, following: true });
    expect(await needsYou(h, BEA)).toEqual([]);
    // Gus heard nothing of what Bea saw.
    expect(gus.frames()).toEqual([]);
    expect(JSON.stringify(read.body.interaction)).not.toContain("seenUpTo");
  });

  test("an agent's read never marks the thread seen, and an agent may not mark it", async () => {
    const { h, id } = await seed();
    await say(h, ADA, id, "one more");
    await h.request(member(BEA, "agent"), "GET", `/interaction/${id}`);
    expect(await needsYou(h, BEA)).toEqual(["thread-reply"]);
    const r = await h.request(member(BEA, "agent"), "POST", `/interaction/${id}/seen`, {});
    expect(r.status).toBe(403);
    expect(await needsYou(h, BEA)).toEqual(["thread-reply"]);
  });

  test("a message that arrives while the thread is open is marked seen up to what it shows", async () => {
    const { h, id } = await seed();
    const first = await say(h, ADA, id, "one");
    const second = await say(h, ADA, id, "two");
    const bea = h.connect(member(BEA));
    const r = await h.request(member(BEA), "POST", `/interaction/${id}/seen`, { upTo: first });
    expect(r.status).toBe(200);
    expect(await needsYou(h, BEA)).toEqual(["thread-reply"]);
    await h.request(member(BEA), "POST", `/interaction/${id}/seen`, { upTo: second });
    expect(await needsYou(h, BEA)).toEqual([]);
    // A repeat journals nothing more.
    const before = h.space.runtime.journal.lastSeq("interaction", id);
    await h.request(member(BEA), "POST", `/interaction/${id}/seen`, { upTo: second });
    expect(h.space.runtime.journal.lastSeq("interaction", id)).toBe(before);
    // Bea's own socket heard her attention change.
    expect(framesOf(bea, "attention").length).toBeGreaterThan(0);
  });

  test("a mention is not cleared by opening", async () => {
    const { h, id } = await seed();
    await say(h, GUS, id, "@Bea again", { tokens: [mention(BEA)] });
    await h.request(member(BEA), "GET", `/interaction/${id}`);
    expect(await needsYou(h, BEA)).toEqual(["mentioned"]);
  });

  test("an agent's wait never wakes on what a person saw or follows", async () => {
    const { h, id } = await seed();
    const since = h.space.runtime.journal.lastSeq("interaction", id);
    await h.request(member(BEA), "GET", `/interaction/${id}`);
    await h.request(member(BEA), "POST", `/interaction/${id}/follow`, { following: false });
    const w = await h.request(
      member(ADA, "agent"),
      "GET",
      `/interaction/${id}/wait?since=${since}&timeout=0`,
    );
    expect(w.body).toMatchObject({ events: [], timedOut: true });
  });
});

describe("stop following", () => {
  test("a person who stopped following gets no notify and no new reply, until they follow again", async () => {
    const { h, id } = await seed();
    const gus = h.connect(member(GUS));
    const bea = h.connect(member(BEA));
    const off = await h.request(member(GUS), "POST", `/interaction/${id}/follow`, {
      following: false,
    });
    expect(off.body).toMatchObject({ ok: true, following: false });
    // Only Gus's own socket learns it, in his page frame.
    expect(framesOf(gus, "interactions-state").at(-1)).toMatchObject({ notFollowing: [id] });
    expect(framesOf(bea, "interactions-state")).toEqual([]);
    await say(h, ADA, id, "next");
    expect(framesOf(gus, "notify")).toEqual([]);
    expect(await needsYou(h, GUS)).toEqual([]);
    expect(framesOf(bea, "notify")).toHaveLength(1);
    // Bea's page frame never names Gus's choice.
    for (const f of framesOf(bea, "interactions-state")) expect(f.notFollowing).toBeUndefined();
    expect((await h.request(member(GUS), "GET", `/interaction/${id}`)).body.following).toBe(false);
    await h.request(member(GUS), "POST", `/interaction/${id}/follow`, { following: true });
    await say(h, ADA, id, "after");
    expect(framesOf(gus, "notify")).toHaveLength(1);
  });

  test("a mention reaches them anyway and makes them follow again", async () => {
    const { h, id } = await seed();
    await h.request(member(GUS), "POST", `/interaction/${id}/follow`, { following: false });
    const gus = h.connect(member(GUS));
    await say(h, ADA, id, "@Gus", { tokens: [mention(GUS)] });
    expect(framesOf(gus, "notify")).toEqual([expect.objectContaining({ because: "mentioned" })]);
    expect((await h.request(member(GUS), "GET", `/interaction/${id}`)).body.following).toBe(true);
  });

  test("an agent may not change it, and someone who never took part has nothing to follow", async () => {
    const { h, id } = await seed();
    const agent = await h.request(member(GUS, "agent"), "POST", `/interaction/${id}/follow`, {
      following: false,
    });
    expect(agent.status).toBe(403);
    const outsider = "p_omaomaomaomaomaomaom";
    const r = await h.request(member(outsider), "POST", `/interaction/${id}/follow`, {
      following: false,
    });
    expect(r.status).toBe(409);
    expect((await h.request(member(outsider), "GET", `/interaction/${id}`)).body.following).toBe(
      undefined,
    );
  });
});

describe("guests and the journal", () => {
  test("a guest the thread is shared with follows it, and hears only what is shared", async () => {
    const { h, id } = await seed();
    const other = await h.request(member(ADA), "POST", "/interaction", {
      kind: "comment",
      url: PAGE,
      anchor: { level: "element", selector: "main > p", snippet: "x" },
      body: { text: "not shared" },
    });
    const otherId = other.body.interactionId as string;
    const GUEST = "p_gueguegueguegueguegu";
    await h.internal(
      "POST",
      "/internal/access-changed",
      { personId: GUEST, access: { kind: "guest", interactionIds: [id] } },
      1,
    );
    const g = { ...guest(GUEST, [id], "full"), accessEpoch: 1 };
    expect(h.space.runtime.interactions.get(id)?.participants).toContain(GUEST);
    // Opening pays the share debt; after that a new message is a new reply.
    await h.request(g, "GET", `/interaction/${id}`);
    const socket = h.connect(g);
    const ada = { ...member(ADA), accessEpoch: 1 };
    await h.request(ada, "POST", `/interaction/${id}/reply`, { body: { text: "for everyone" } });
    await h.request(ada, "POST", `/interaction/${otherId}/reply`, {
      body: { text: "@Bea only", tokens: [mention(BEA)] },
    });
    expect(framesOf(socket, "notify")).toEqual([
      expect.objectContaining({ interactionId: id, because: "thread-reply" }),
    ]);
    const att = await h.request(g, "GET", "/attention");
    expect(att.body.needsYou.map((r: Json) => r.because)).toEqual(["thread-reply"]);
  });

  test("seen marks and follow state replay from the journal", async () => {
    const { h, id } = await seed();
    await say(h, ADA, id, "one more");
    await h.request(member(BEA), "GET", `/interaction/${id}`);
    await h.request(member(GUS), "POST", `/interaction/${id}/follow`, { following: false });
    const live = h.space.runtime.interactions.get(id);
    const replayed = h.space.runtime.interactionStore.replayFromEvents(id);
    expect(replayed?.seenUpTo).toEqual(live?.seenUpTo);
    expect(replayed?.unfollowed).toEqual(live?.unfollowed);
    h.evict();
    expect((await h.request(member(GUS), "GET", `/interaction/${id}`)).body.following).toBe(false);
    expect(await needsYou(h, BEA)).toEqual([]);
  });
});

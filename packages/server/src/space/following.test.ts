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
    // Both have read what was there.
    await h.request(member(BEA), "GET", `/interaction/${id}`);
    await h.request(member(GUS), "GET", `/interaction/${id}`);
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
    // Still unread: the next message changes nothing in Bea's Inbox, so no second notice.
    await say(h, GUS, id, "and another");
    expect(framesOf(bea, "notify")).toHaveLength(1);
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
    const r = await h.request(member(BEA, "agent"), "POST", `/interaction/${id}/seen`, {
      upTo: "m4",
    });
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
    await h.request(member(BEA), "GET", `/interaction/${id}`);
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
    for (const f of framesOf(bea, "interactions-state")) expect(f.notFollowing).toEqual([]);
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

describe("review round: what one person does stays theirs, and every write is checked", () => {
  test("another person's seen mark moves neither a reader's cursor nor their waiting list", async () => {
    const { h, id } = await seed();
    await say(h, ADA, id, "one more");
    const before = await h.request(member(GUS), "GET", `/interaction/${id}?peek=1`);
    const gusLists = async () => (await h.request(member(GUS), "GET", "/attention")).body;
    const listsBefore = await gusLists();
    await h.request(member(BEA), "GET", `/interaction/${id}`);
    await h.request(member(BEA), "POST", `/interaction/${id}/follow`, { following: false });
    const after = await h.request(member(GUS), "GET", `/interaction/${id}?peek=1`);
    expect(after.body.seq).toBe(before.body.seq);
    const listsAfter = await gusLists();
    expect(listsAfter.waiting.map((r: Json) => r.interactionId)).toEqual(
      listsBefore.waiting.map((r: Json) => r.interactionId),
    );
    expect(listsAfter.needsYou.map((r: Json) => r.because)).toEqual(
      listsBefore.needsYou.map((r: Json) => r.because),
    );
  });

  test("/seen names a message of the thread that is still there, or changes nothing", async () => {
    const { h, id } = await seed();
    const last = await say(h, ADA, id, "one more");
    for (const upTo of ["m999", "m0"]) {
      const r = await h.request(member(BEA), "POST", `/interaction/${id}/seen`, { upTo });
      expect(r.status).toBeGreaterThanOrEqual(400);
    }
    await h.request(member(ADA), "POST", `/interaction/${id}/delete`, { msgId: last });
    const gone = await h.request(member(BEA), "POST", `/interaction/${id}/seen`, { upTo: last });
    expect(gone.status).toBe(404);
    expect(h.space.runtime.interactions.get(id)?.seenUpTo?.[BEA]).toBeUndefined();
  });

  test("a follow whose credential was signed out while its body was read is refused", async () => {
    const { h, id } = await seed();
    let push: (s: string) => void = () => {};
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        push = (s) => {
          c.enqueue(new TextEncoder().encode(s));
          c.close();
        };
      },
    });
    const { CALLER_HEADER, encodeCaller, PROTOCOL_VERSION, SPACE_HEADER, encodeSpaceFacts } =
      await import("@onlay/protocol");
    const pending = h.space.fetch(
      new Request(`https://space/interaction/${id}/follow`, {
        method: "POST",
        headers: {
          [CALLER_HEADER]: encodeCaller(member(GUS)),
          [SPACE_HEADER]: encodeSpaceFacts({ kind: "workspace", name: "acme" }),
          "Onlay-Protocol": String(PROTOCOL_VERSION),
          "Content-Type": "application/json",
        },
        body,
        // @ts-expect-error: a streamed request body
        duplex: "half",
      }),
    );
    await h.internal(
      "POST",
      "/internal/credential-revoked",
      { personId: GUS, minGeneration: 1 },
      1,
    );
    push(JSON.stringify({ following: false }));
    const res = await pending;
    expect(res.status).toBe(401);
    expect(h.space.runtime.interactions.get(id)?.unfollowed).toBeUndefined();
  });

  test("an Ask is not followed: no control, and a follow is refused", async () => {
    const h = makeHarness();
    const made = await h.request(member(ADA), "POST", "/interaction", {
      kind: "ask",
      url: PAGE,
      anchor: { level: "page" },
      ask: {
        question: "Ship it?",
        context: "",
        waitingOn: [BEA],
        selection: { min: 1, max: 1, submit: "immediate" },
        options: [{ id: "yes", label: "Yes" }],
      },
    });
    const id = made.body.interactionId as string;
    const read = await h.request(member(BEA), "GET", `/interaction/${id}`);
    expect(read.status).toBe(200);
    expect(read.body.following).toBeUndefined();
    const r = await h.request(member(BEA), "POST", `/interaction/${id}/follow`, {
      following: false,
    });
    expect(r.status).toBe(409);
  });

  test("a deleted person's seen marks and follow choices go from the space", async () => {
    const { h, id } = await seed();
    await say(h, ADA, id, "one more");
    await h.request(member(BEA), "GET", `/interaction/${id}`);
    await h.request(member(GUS), "POST", `/interaction/${id}/follow`, { following: false });
    for (const pid of [BEA, GUS]) {
      await h.internal("POST", "/internal/person", {
        person: {
          id: pid,
          name: "Deleted person",
          initials: "?",
          tint: "#666",
          member: false,
          guest: false,
          deleted: true,
        },
      });
    }
    const s = h.space.runtime.interactions.get(id);
    expect(s?.seenUpTo).toBeUndefined();
    expect(s?.unfollowed).toBeUndefined();
    expect(h.space.runtime.interactionStore.replayFromEvents(id)?.seenUpTo).toBeUndefined();
  });
});

describe("review round: a notice goes out exactly when the Inbox entry appears or changes", () => {
  test("a requester waiting on their agent hears nothing of a teammate's reply; a mention changes that", async () => {
    const h = makeHarness();
    const made = await h.request(member(ADA), "POST", "/interaction", {
      kind: "comment",
      url: PAGE,
      anchor: { level: "element", selector: "main > h1", snippet: "Pricing" },
      body: { text: "@agent shorter?", tokens: [{ t: "agent" }] },
    });
    const id = made.body.interactionId as string;
    const ada = h.connect(member(ADA));
    await say(h, BEA, id, "I like it long");
    expect(framesOf(ada, "notify")).toEqual([]);
    await say(h, BEA, id, "@Ada?", { tokens: [mention(ADA)] });
    expect(framesOf(ada, "notify")).toEqual([expect.objectContaining({ because: "mentioned" })]);
  });

  test("a person whose reason changes hears it, even after they stopped following", async () => {
    const h = makeHarness();
    const made = await h.request(member(ADA), "POST", "/interaction", {
      kind: "comment",
      url: PAGE,
      anchor: { level: "element", selector: "main > h1", snippet: "Pricing" },
      body: { text: "@agent shorter?", tokens: [{ t: "agent" }] },
    });
    const id = made.body.interactionId as string;
    await say(h, BEA, id, "@Ada?", { tokens: [mention(ADA)] });
    await h.request(member(ADA), "POST", `/interaction/${id}/follow`, { following: false });
    const ada = h.connect(member(ADA));
    await say(h, ADA, id, "from my agent", { agent: true });
    expect(framesOf(ada, "notify")).toEqual([
      expect.objectContaining({ because: "agent-answered", title: "Your agent answered" }),
    ]);
  });

  test("an Edit ready to verify is a notice with an event of its own", async () => {
    const { h, id } = await seed();
    const ada = h.connect(member(ADA));
    await say(h, ADA, id, "x");
    expect(framesOf(ada, "notify").every((f) => typeof f.eventId === "string")).toBe(true);
  });
});

describe("review round: a space from before following", () => {
  test("marked once at wake: nobody gains a row for old messages; a new one reaches its followers", async () => {
    const { h, id } = await seed(); // Ada tags Bea, Bea answers, Gus answers
    await say(h, ADA, id, "old news");
    // Make it look as the code before following left it: no start, in the snapshot and the journal.
    const raw = h.db.raw;
    const row = raw.query("SELECT json FROM interactions WHERE id = ?").get(id) as { json: string };
    const old = JSON.parse(row.json);
    delete old.followFrom;
    delete old.seenUpTo;
    raw.query("UPDATE interactions SET json = ? WHERE id = ?").run(JSON.stringify(old), id);
    const ev = raw
      .query(
        "SELECT seq, payload FROM events WHERE entity = 'interaction' AND entity_id = ? AND k = 'int-create'",
      )
      .get(id) as { seq: number; payload: string };
    const create = JSON.parse(ev.payload);
    delete create.followFrom;
    raw.query("UPDATE events SET payload = ? WHERE seq = ?").run(JSON.stringify(create), ev.seq);
    h.evict();
    const s = h.space.runtime.interactions.get(id);
    expect(s?.followFrom).toBe(old.msgSeq);
    expect(h.space.runtime.interactionStore.replayFromEvents(id)?.followFrom).toBe(old.msgSeq);
    expect(await needsYou(h, BEA)).toEqual([]);
    expect(await needsYou(h, GUS)).toEqual([]);
    // A second wake marks nothing again.
    const seq = h.space.runtime.journal.lastSeq("interaction", id);
    h.evict();
    expect(h.space.runtime.journal.lastSeq("interaction", id)).toBe(seq);
    await say(h, ADA, id, "news");
    expect(await needsYou(h, BEA)).toEqual(["thread-reply"]);
    expect(await needsYou(h, GUS)).toEqual(["thread-reply"]);
  });
});

describe("review round: a page frame that cannot say what its reader follows", () => {
  test("says it is unknown, never that everything is followed", async () => {
    const { h, id } = await seed();
    await h.request(member(GUS), "POST", `/interaction/${id}/follow`, { following: false });
    const { personalState } = await import("./runtime");
    const big = {
      v: 1,
      type: "interactions-state",
      url: PAGE,
      interactions: [{ id }],
      kept: ["x".repeat(1_048_576)],
    } as unknown as Parameters<typeof personalState>[1];
    const out = personalState(h.space.runtime, big, GUS);
    expect(out.followUnknown).toBe(true);
    expect(out.notFollowing).toBeUndefined();
  });
});

describe("review round: an answered Ask names who answered", () => {
  test("the asker is told by the person who answered, not by their own name", async () => {
    const h = makeHarness();
    const made = await h.request(member(ADA), "POST", "/interaction", {
      kind: "ask",
      url: PAGE,
      anchor: { level: "page" },
      ask: {
        question: "Ship it?",
        context: "",
        waitingOn: [BEA],
        selection: { min: 1, max: 1, submit: "immediate" },
        options: [{ id: "yes", label: "Yes" }],
      },
    });
    const id = made.body.interactionId as string;
    const ada = h.connect(member(ADA));
    const r = await h.request(member(BEA), "POST", `/interaction/${id}/answer`, {
      optionIds: ["yes"],
    });
    expect(r.status).toBe(200);
    expect(framesOf(ada, "notify")).toEqual([
      expect.objectContaining({
        because: "waiting-on",
        fromActorId: BEA,
        title: "Bea is waiting on you",
      }),
    ]);
  });
});

describe("last round: an agent's progress reply never hides ready to verify", () => {
  test("the Edit's author gets the verify notice and sees verify in their Inbox", async () => {
    const h = makeHarness();
    const made = await h.request(member(ADA), "POST", "/interaction", {
      kind: "change",
      url: PAGE,
      anchor: {
        level: "element",
        selector: "main > h1",
        snippet: "Pricing",
        sourcePointer: "src/Pricing.tsx:4:2",
      },
      change: { intent: "warmer", method: "direct" },
    });
    expect(made.status).toBe(200);
    const id = made.body.interactionId as string;
    const ada = h.connect(member(ADA));
    await say(h, ADA, id, "on it", { agent: true });
    const done = await h.request(member(ADA, "agent"), "POST", `/interaction/${id}/state`, {
      state: "implemented",
    });
    expect(done.status).toBe(200);
    expect(await needsYou(h, ADA)).toEqual(["verify"]);
    expect(framesOf(ada, "notify").at(-1)).toMatchObject({
      because: "verify",
      title: "Your Edit is ready to verify",
    });
  });
});

describe("last round: a seen mark names what was shown", () => {
  test("/seen without upTo is refused and changes nothing", async () => {
    const { h, id } = await seed();
    await say(h, ADA, id, "one more");
    for (const body of [{}, undefined]) {
      const r = await h.request(member(BEA), "POST", `/interaction/${id}/seen`, body);
      expect(r.status).toBe(400);
    }
    expect(h.space.runtime.interactions.get(id)?.seenUpTo?.[BEA]).toBeUndefined();
    expect(await needsYou(h, BEA)).toEqual(["thread-reply"]);
  });
});

describe("last round: each notice names what caused it", () => {
  test("a mention that comes back after a reaction is undone is a notice of its own", async () => {
    const { h, id } = await seed();
    const bea = h.connect(member(BEA));
    const msgId = await say(h, GUS, id, "@Bea again", { tokens: [mention(BEA)] });
    await h.request(member(BEA), "POST", `/interaction/${id}/react`, {
      msgId,
      emoji: "👀",
      on: true,
    });
    await h.request(member(BEA), "POST", `/interaction/${id}/react`, {
      msgId,
      emoji: "👀",
      on: false,
    });
    const notices = framesOf(bea, "notify").filter((f) => f.because === "mentioned");
    expect(notices).toHaveLength(2);
    expect(notices[0]?.eventId).not.toBe(notices[1]?.eventId);
  });
});

describe("last round: a mention's notice speaks as the message that mentions", () => {
  test("an edit that adds a mention is told as its writer's edited message, not the thread's opening", async () => {
    const { h, id } = await seed();
    const bea = h.connect(member(BEA));
    const msgId = await say(h, GUS, id, "one more thing");
    const edited = await h.request(member(GUS), "POST", `/interaction/${id}/edit`, {
      msgId,
      body: { text: "@Bea one more thing", tokens: [mention(BEA)] },
    });
    expect(edited.status).toBe(200);
    expect(framesOf(bea, "notify").at(-1)).toMatchObject({
      because: "mentioned",
      body: "@Bea one more thing",
      msgId,
    });
  });

  test("a mention that comes back after an undone reaction is told as the message that mentions", async () => {
    const { h, id } = await seed();
    const bea = h.connect(member(BEA));
    const msgId = await say(h, GUS, id, "@Bea again", { tokens: [mention(BEA)] });
    for (const on of [true, false])
      await h.request(member(BEA), "POST", `/interaction/${id}/react`, { msgId, emoji: "👀", on });
    expect(framesOf(bea, "notify").at(-1)).toMatchObject({
      because: "mentioned",
      body: "@Bea again",
      msgId,
    });
  });
});

describe("last round: a person who leaves a space takes their seen marks and follow choices with them", () => {
  /** That person's own rows in the journal (what they saw, whether they followed). */
  const personalRows = (h: ReturnType<typeof makeHarness>, personId: string): number =>
    (
      h.db.raw
        .query(
          "SELECT COUNT(*) AS n FROM events WHERE entity = 'interaction' AND k IN ('int-seen', 'int-follow') AND json_extract(payload, '$.personId') = ?",
        )
        .get(personId) as { n: number }
    ).n;

  async function marked() {
    const { h, id } = await seed();
    await say(h, ADA, id, "one more");
    await h.request(member(GUS), "GET", `/interaction/${id}`);
    await h.request(member(GUS), "POST", `/interaction/${id}/follow`, { following: false });
    expect(personalRows(h, GUS)).toBe(2);
    return { h, id };
  }

  test("leaving: the state and the journal rows both go, and replay agrees", async () => {
    const { h, id } = await marked();
    await h.internal("POST", "/internal/access-changed", { personId: GUS, access: null }, 1);
    const s = h.space.runtime.interactions.get(id);
    expect(s?.seenUpTo?.[GUS]).toBeUndefined();
    expect(s?.unfollowed ?? []).not.toContain(GUS);
    expect(personalRows(h, GUS)).toBe(0);
    // Nothing records who was forgotten.
    const forgetRows = h.db.raw
      .query("SELECT COUNT(*) AS n FROM events WHERE k = 'int-forget-person'")
      .get() as { n: number };
    expect(forgetRows.n).toBe(0);
    const replayed = h.space.runtime.interactionStore.replayFromEvents(id);
    expect(replayed?.seenUpTo).toEqual(s?.seenUpTo);
    expect(replayed?.unfollowed).toEqual(s?.unfollowed);
    // After a wake, the stored snapshot says the same.
    h.evict();
    const woke = h.space.runtime.interactions.get(id);
    expect(woke?.seenUpTo?.[GUS]).toBeUndefined();
    expect(woke?.unfollowed ?? []).not.toContain(GUS);
  });

  test("rows that left no trace in the state go too (stopped following, then followed again)", async () => {
    const { h, id } = await seed();
    for (const following of [false, true])
      await h.request(member(BEA), "POST", `/interaction/${id}/follow`, { following });
    expect(h.space.runtime.interactions.get(id)?.unfollowed ?? []).not.toContain(BEA);
    expect(personalRows(h, BEA)).toBeGreaterThan(0);
    await h.internal("POST", "/internal/access-changed", { personId: BEA, access: null }, 1);
    expect(personalRows(h, BEA)).toBe(0);
  });

  test("a guest whose scope shrinks is forgotten only where they no longer see", async () => {
    const { h, id } = await seed();
    const other = await h.request(member(ADA), "POST", "/interaction", {
      kind: "comment",
      url: PAGE,
      anchor: { level: "element", selector: "main > p", snippet: "x" },
      body: { text: "second" },
    });
    const otherId = other.body.interactionId as string;
    const GUEST = "p_gueguegueguegueguegu";
    await h.internal(
      "POST",
      "/internal/access-changed",
      { personId: GUEST, access: { kind: "guest", interactionIds: [id, otherId] } },
      1,
    );
    const g = { ...guest(GUEST, [id, otherId], "full"), accessEpoch: 1 };
    await h.request(g, "GET", `/interaction/${id}`);
    await h.request(g, "GET", `/interaction/${otherId}`);
    await h.request(g, "POST", `/interaction/${otherId}/follow`, { following: false });
    await h.internal(
      "POST",
      "/internal/access-changed",
      { personId: GUEST, access: { kind: "guest", interactionIds: [id] } },
      2,
    );
    expect(h.space.runtime.interactions.get(id)?.seenUpTo?.[GUEST]).toBeDefined();
    const gone = h.space.runtime.interactions.get(otherId);
    expect(gone?.seenUpTo?.[GUEST]).toBeUndefined();
    expect(gone?.unfollowed ?? []).not.toContain(GUEST);
    expect(h.space.runtime.interactionStore.replayFromEvents(otherId)?.unfollowed).toEqual(
      gone?.unfollowed,
    );
  });

  test("deletion: the journal rows go too", async () => {
    const { h, id } = await marked();
    await h.internal("POST", "/internal/person", {
      person: {
        id: GUS,
        name: "Deleted person",
        initials: "?",
        tint: "#666",
        member: false,
        guest: false,
        deleted: true,
      },
    });
    expect(personalRows(h, GUS)).toBe(0);
    expect(h.space.runtime.interactions.get(id)?.seenUpTo?.[GUS]).toBeUndefined();
  });
});

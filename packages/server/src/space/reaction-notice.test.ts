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
import { decryptAes128Gcm, makeUaKeys } from "./testing/webpush-receiver";

/**
 * A reaction to your message is told to you: a notice only (the `notify`
 * frame and web push), never an Inbox entry. Only its author hears of it (a
 * message their agent wrote counts as theirs), only when another person turns
 * a reaction on, and only on a socket that may see the thread now; whether
 * they follow the thread does not matter. Removing one, repeating one, one's
 * own, and one on a system message tell no one.
 */

async function thread(h: ReturnType<typeof makeHarness>) {
  const made = await h.request(member(ADA), "POST", "/interaction", {
    kind: "comment",
    url: PAGE,
    anchor: { level: "element", selector: "main > h1", snippet: "Pricing" },
    body: { text: "Monthly reads better.\nsecond line" },
  });
  return made.body.interactionId as string;
}

async function say(
  h: ReturnType<typeof makeHarness>,
  who: string,
  id: string,
  text: string,
  agent = false,
) {
  const r = await h.request(
    member(who, agent ? "agent" : "full"),
    "POST",
    `/interaction/${id}/reply`,
    {
      body: { text },
    },
  );
  expect(r.status).toBe(200);
  return r.body.msgId as string;
}

async function react(
  h: ReturnType<typeof makeHarness>,
  who: ReturnType<typeof member>,
  id: string,
  msgId: string,
  emoji: string,
  on = true,
) {
  const r = await h.request(who, "POST", `/interaction/${id}/react`, { msgId, emoji, on });
  expect(r.status).toBe(200);
}

async function attention(h: ReturnType<typeof makeHarness>, who: string) {
  const r = await h.request(member(who), "GET", "/attention");
  return { needsYou: r.body.needsYou as Json[], count: r.body.needsYouCount };
}

describe("a reaction to your message", () => {
  test("is told to its author: who, the emoji, the message's first line; no Inbox entry", async () => {
    const h = makeHarness();
    const id = await thread(h);
    const first = (await h.request(member(ADA), "GET", `/interaction/${id}`)).body.interaction
      .thread[0].msgId as string;
    const before = await attention(h, ADA);
    const ada = h.connect(member(ADA));
    const bea = h.connect(member(BEA));
    const gus = h.connect(member(GUS));
    await react(h, member(BEA), id, first, "👍");
    const seq = h.space.runtime.journal.lastSeq("interaction", id);
    expect(framesOf(ada, "notify")).toEqual([
      {
        v: 1,
        type: "notify",
        interactionId: id,
        kind: "comment",
        title: "Bea reacted with 👍",
        body: "Monthly reads better.\nsecond line",
        url: PAGE,
        because: "reaction",
        msgId: first,
        fromActorId: BEA,
        eventId: `reaction#${seq}`,
      },
    ]);
    expect(framesOf(bea, "notify")).toEqual([]);
    expect(framesOf(gus, "notify")).toEqual([]);
    // Nothing to do about it: the Inbox and its count are as they were.
    expect(await attention(h, ADA)).toEqual(before);
  });

  test("a message the author's agent wrote counts as theirs; unfollowing does not stop it", async () => {
    const h = makeHarness();
    const id = await thread(h);
    const byAgent = await say(h, ADA, id, "From Ada's agent", true);
    await h.request(member(ADA), "POST", `/interaction/${id}/follow`, { following: false });
    const ada = h.connect(member(ADA));
    await react(h, member(GUS), id, byAgent, "🎉");
    expect(framesOf(ada, "notify")).toEqual([
      expect.objectContaining({
        because: "reaction",
        title: "Gus reacted with 🎉",
        msgId: byAgent,
        fromActorId: GUS,
        body: "From Ada's agent",
      }),
    ]);
  });

  test("never for one's own, someone else's message, a removal, a repeat, or a system message", async () => {
    const h = makeHarness();
    const id = await thread(h);
    const first = (await h.request(member(ADA), "GET", `/interaction/${id}`)).body.interaction
      .thread[0].msgId as string;
    const gusMsg = await say(h, GUS, id, "me too");
    const ada = h.connect(member(ADA));
    const gus = h.connect(member(GUS));
    // Ada's own reaction to her own message.
    await react(h, member(ADA), id, first, "👍");
    expect(framesOf(ada, "notify")).toEqual([]);
    // Bea on Gus's message: Gus hears, Ada does not.
    await react(h, member(BEA), id, gusMsg, "👀");
    expect(framesOf(gus, "notify")).toHaveLength(1);
    expect(framesOf(ada, "notify")).toEqual([]);
    // Bea on Ada's: once; the repeat while it is on, and its removal, tell no one.
    await react(h, member(BEA), id, first, "❤️");
    await react(h, member(BEA), id, first, "❤️");
    await react(h, member(BEA), id, first, "❤️", false);
    expect(framesOf(ada, "notify")).toHaveLength(1);
    // A system note has no author to tell.
    await h.request(member(ADA), "POST", `/interaction/${id}/resolve`, {});
    await h.request(member(ADA), "POST", `/interaction/${id}/reopen`, {});
    const notes = (await h.request(member(ADA), "GET", `/interaction/${id}`)).body.interaction
      .thread as Json[];
    const note = [...notes].reverse().find((m) => m.system === true);
    expect(note).toBeDefined();
    const all = [ada, gus, h.connect(member(BEA))];
    const counts = all.map((s) => framesOf(s, "notify").length);
    await react(h, member(BEA), id, note?.msgId as string, "👍");
    expect(all.map((s) => framesOf(s, "notify").length)).toEqual(counts);
  });

  test("only a socket that may see the thread now is told", async () => {
    const h = makeHarness();
    const id = await thread(h);
    // Gus, a guest the thread is shared with, writes in it.
    const gusMsg = (
      await h.request(guest(GUS, [id], "full"), "POST", `/interaction/${id}/reply`, {
        body: { text: "from a guest" },
      })
    ).body.msgId as string;
    const sees = h.connect(guest(GUS, [id], "full"));
    const blind = h.connect(guest(GUS, ["00000000-0000-4000-8000-000000000000"], "full"));
    await react(h, member(BEA), id, gusMsg, "👍");
    expect(framesOf(sees, "notify")).toEqual([
      expect.objectContaining({ because: "reaction", msgId: gusMsg }),
    ]);
    expect(framesOf(blind, "notify")).toEqual([]);
  });

  test("web push says the same words and opens the thread", async () => {
    const sent: Array<{ url: string; body: Uint8Array }> = [];
    const h = makeHarness({
      allowHttpPush: true,
      fetch: (async (url: string, init: RequestInit) => {
        sent.push({ url, body: new Uint8Array(init.body as ArrayBuffer) });
        return new Response(null, { status: 201 });
      }) as unknown as typeof fetch,
    });
    const ua = makeUaKeys();
    await h.request(member(ADA, "interaction"), "POST", "/push/subscribe", {
      endpoint: "https://fcm.googleapis.com/fcm/send/ada",
      keys: { p256dh: ua.p256dh, auth: ua.auth },
    });
    const id = await thread(h);
    const first = (await h.request(member(ADA), "GET", `/interaction/${id}`)).body.interaction
      .thread[0].msgId as string;
    await react(h, member(BEA), id, first, "👍");
    await new Promise((r) => setTimeout(r, 30));
    expect(sent.map((s) => s.url)).toEqual(["https://fcm.googleapis.com/fcm/send/ada"]);
    const payload = JSON.parse(
      new TextDecoder().decode(
        decryptAes128Gcm(ua.uaPrivate, ua.authSecret, Buffer.from(sent[0]?.body ?? [])),
      ),
    );
    expect(payload).toMatchObject({
      interactionId: id,
      title: "Bea reacted with 👍",
      body: "Monthly reads better.",
      url: `/app/#/t/s_aaaaaaaaaaaaaaaaaaaa/${id}`,
    });
  });
});

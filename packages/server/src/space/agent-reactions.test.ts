import { describe, expect, test } from "bun:test";
import { LIMITS } from "@onlay/protocol";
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
 * An agent reacts, through MCP, so its person knows it has seen an item. The
 * reaction is the agent's own act, kept apart from its person's: told to the
 * message's author as "{name}'s agent reacted" (or "Your agent reacted" to
 * the person whose agent it is), never an answer to agent work, never paying
 * the person's debts, refused while another person's agent holds the item.
 */

async function seed() {
  const h = makeHarness();
  const created = await h.request(member(ADA), "POST", "/interaction", {
    kind: "comment",
    url: PAGE,
    anchor: { level: "element", selector: "main > h1", snippet: "Pricing" },
    body: { text: "@agent tighten this?\nsecond line", tokens: [{ t: "agent" }] },
  });
  const id = created.body.interactionId as string;
  const first = (await h.request(member(ADA), "GET", `/interaction/${id}`)).body.interaction
    .thread[0].msgId as string;
  return { h, id, first };
}

async function react(
  h: ReturnType<typeof makeHarness>,
  who: ReturnType<typeof member>,
  id: string,
  msgId: string,
  emoji: string,
  on = true,
) {
  return h.request(who, "POST", `/interaction/${id}/react`, { msgId, emoji, on });
}

const msgOf = async (h: ReturnType<typeof makeHarness>, id: string, msgId: string) =>
  (
    (await h.request(member(ADA), "GET", `/interaction/${id}?peek=1`)).body.interaction
      .thread as Json[]
  ).find((m) => m.msgId === msgId);

describe("an agent's reaction", () => {
  test('its own person is told "Your agent reacted"; it sits apart from the person\'s own', async () => {
    const { h, id, first } = await seed();
    const ada = h.connect(member(ADA));
    const before = (await h.request(member(ADA), "GET", "/attention")).body;
    expect((await react(h, member(ADA, "agent"), id, first, "👀")).status).toBe(200);
    expect(framesOf(ada, "notify")).toEqual([
      expect.objectContaining({
        because: "reaction",
        title: "Your agent reacted with 👀",
        msgId: first,
        fromActorId: ADA,
        agent: true,
        body: "@agent tighten this?\nsecond line",
      }),
    ]);
    // Ada's own 👀 too: both stand, each its own.
    await react(h, member(ADA), id, first, "👀");
    const m = await msgOf(h, id, first);
    expect(m?.reactions).toEqual({ "👀": [ADA] });
    expect(m?.agentReactions).toEqual({ "👀": [ADA] });
    // A notice only: the Inbox is as it was.
    const after = (await h.request(member(ADA), "GET", "/attention")).body;
    expect(after.needsYou).toEqual(before.needsYou);
  });

  test("another person's agent is named as such; the person's own reaction has its own key", async () => {
    const { h, id, first } = await seed();
    const ada = h.connect(member(ADA));
    await react(h, member(BEA, "agent"), id, first, "👀");
    await react(h, member(BEA), id, first, "👀");
    const [byAgent, byPerson] = framesOf(ada, "notify");
    expect(byAgent).toMatchObject({
      title: "Bea's agent reacted with 👀",
      agent: true,
      fromActorId: BEA,
    });
    expect(byPerson).toMatchObject({ title: "Bea reacted with 👀", fromActorId: BEA });
    expect(byPerson?.agent).toBeUndefined();
    expect(byPerson?.eventId).not.toBe(byAgent?.eventId);
  });

  test("a message its own agent wrote for the same person tells no one", async () => {
    const { h, id } = await seed();
    const own = (
      await h.request(member(ADA, "agent"), "POST", `/interaction/${id}/reply`, {
        body: { text: "Shorter: twelve a month." },
      })
    ).body.msgId as string;
    const ada = h.connect(member(ADA));
    await react(h, member(ADA, "agent"), id, own, "✅");
    expect(framesOf(ada, "notify")).toEqual([]);
    expect((await msgOf(h, id, own))?.agentReactions).toEqual({ "✅": [ADA] });
  });

  test("says seen, not done: agent work stays pending; a repeat changes nothing", async () => {
    const { h, id, first } = await seed();
    const seq = () => h.space.runtime.journal.lastSeq("interaction", id);
    await react(h, member(ADA, "agent"), id, first, "👀");
    const work = await h.request(member(ADA, "agent"), "GET", "/agent-work");
    expect(work.body.yours[0]?.status).toBe("pending");
    const at = seq();
    expect((await react(h, member(ADA, "agent"), id, first, "👀")).status).toBe(200);
    expect(seq()).toBe(at);
  });

  test("renews the holder's lease, and is refused while another person's agent holds the item", async () => {
    const { h, id, first } = await seed();
    await h.request(member(ADA, "agent"), "POST", `/interaction/${id}/agent/take`);
    h.clock.advance(60_000);
    await react(h, member(ADA, "agent"), id, first, "👀");
    const after = (await h.request(member(ADA), "GET", `/interaction/${id}?peek=1`)).body
      .interaction.agentWork;
    expect(after).toMatchObject({ status: "taken", takenBy: ADA });
    expect(after.leaseUntil).toBe(h.clock.now() + LIMITS.AGENT_LEASE_MS);
    const held = await react(h, member(BEA, "agent"), id, first, "🎉");
    expect(held.body.error).toMatchObject({ code: "conflict", reason: "held" });
    expect((await msgOf(h, id, first))?.agentReactions).toEqual({ "👀": [ADA] });
  });

  test("a guest's agent may react where the guest may, and nowhere else", async () => {
    const { h, id, first } = await seed();
    const ok = await react(h, guest(GUS, [id], "agent"), id, first, "👀");
    expect(ok.status).toBe(200);
    const elsewhere = await react(
      h,
      guest(GUS, ["00000000-0000-4000-8000-000000000000"], "agent"),
      id,
      first,
      "👀",
    );
    expect(elsewhere.status).toBe(404);
  });

  test("replay agrees: the agent's reaction comes back as the agent's", async () => {
    const { h, id, first } = await seed();
    await react(h, member(ADA, "agent"), id, first, "👀");
    const rows = h.db.raw.query("SELECT payload FROM events WHERE k = 'int-react'").all() as Array<{
      payload: string;
    }>;
    expect(rows.map((r) => JSON.parse(r.payload).agent)).toEqual([true]);
    const replayed = h.space.runtime.interactionStore.replayFromEvents(id);
    expect(replayed?.thread[0]?.agentReactions).toEqual({ "👀": [ADA] });
    expect(replayed?.thread[0]?.reactions).toBeUndefined();
    expect(replayed?.thread[0]).toEqual(h.space.runtime.interactions.get(id)?.thread[0]);
  });
});

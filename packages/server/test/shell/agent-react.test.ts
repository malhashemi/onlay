// An agent reacts through the real `/mcp` so its person knows it has seen an
// item: the message's author is told it was the agent, the person's own debts
// and the agent work stay as they were, a repeat changes nothing, another
// person's agent's hold refuses it, and `read` shows what is there.
import type { InboxResponse } from "@onlay/protocol";
import { describe, expect, test } from "vitest";
import { call, devSignIn, seedWorkspace, type Who } from "../support/client";
import { agentOf, interaction, openSpaceSocket, PAGE, type Rpc, tool, until } from "../support/mcp";

async function reasons(who: Who, id: string): Promise<string[]> {
  const inbox = (await (await call(who, "GET", "/api/inbox")).json()) as InboxResponse;
  return inbox.needsYou.filter((r) => r.interactionId === id).map((r) => r.because ?? "");
}

describe("an agent's reaction through MCP", () => {
  test("seen, not done: told to the author as the agent's; nothing else moves", async () => {
    const maya = await devSignIn(undefined, "Maya");
    const sara = await devSignIn(undefined, "Sara");
    const { id: space } = await seedWorkspace([maya], [sara]);
    const created = await call(
      maya,
      "POST",
      `/s/${space}/interaction`,
      {
        kind: "comment",
        url: PAGE,
        anchor: { level: "element", selector: "main > h1", snippet: "Pricing" },
        body: {
          text: "@Sara @agent can this be shorter?",
          tokens: [{ t: "actor", actorId: sara.person.id }, { t: "agent" }],
        },
      },
      "extension",
    );
    expect(created.status).toBe(200);
    const id = ((await created.json()) as { interactionId: string }).interactionId;
    const ref = `${space}/${id}`;
    const msgId = ((await interaction(maya, space, id)).thread as Rpc[])[0]?.msgId as string;
    expect(await reasons(sara, id)).toEqual(["mentioned"]);

    const mSock = await openSpaceSocket(maya, space);
    const reacted = await tool(agentOf(sara), "react", { ref, msgId, emoji: "👀" });
    expect(reacted.isError).toBe(false);
    expect(reacted.text).toBe(
      `Reacted with ⟦👀⟧ to ${msgId} on ${ref}, marked as the agent of ⟦Sara⟧. A reaction is not an answer; reply when you have one.`,
    );
    await until(() => mSock.frames.some((f) => f.type === "notify"));
    expect(mSock.frames.find((f) => f.type === "notify")).toMatchObject({
      because: "reaction",
      title: "Sara's agent reacted with 👀",
      msgId,
      fromActorId: sara.person.id,
      agent: true,
    });
    // Sara's own debt stands; the agent work is still pending; no Inbox row for Maya.
    expect(await reasons(sara, id)).toEqual(["mentioned"]);
    const s = await interaction(maya, space, id);
    expect(s.agentWork?.status).toBe("pending");
    expect((s.thread as Rpc[])[0]?.agentReactions).toEqual({ "👀": [sara.person.id] });
    expect((s.thread as Rpc[])[0]?.reactions).toBeUndefined();

    // A repeat changes nothing and says so.
    const again = await tool(agentOf(sara), "react", { ref, msgId, emoji: "👀" });
    expect(again.isError).toBe(false);
    expect(again.text).toContain("already");
    expect(mSock.frames.filter((f) => f.type === "notify")).toHaveLength(1);

    // read shows it, the agent's marked.
    const read = await tool(agentOf(maya), "read", { ref });
    expect(read.text).toContain("reactions: ⟦👀⟧ ⟦Sara⟧ (agent)");

    // Another person's agent holds it: refused, and nothing changes.
    expect((await tool(agentOf(maya), "take", { ref })).isError).toBe(false);
    const held = await tool(agentOf(sara), "react", { ref, msgId, emoji: "🎉" });
    expect(held.isError).toBe(true);
    expect(held.text).toMatch(/held by another agent/);
    const after = await interaction(maya, space, id);
    expect((after.thread as Rpc[])[0]?.agentReactions).toEqual({ "👀": [sara.person.id] });

    // A system note takes no reaction from an agent, and the tool says so in one sentence.
    await call(maya, "POST", `/s/${space}/interaction/${id}/resolve`, {}, "extension");
    await call(maya, "POST", `/s/${space}/interaction/${id}/reopen`, {}, "extension");
    const notes = ((await interaction(maya, space, id)).thread as Rpc[]).filter((m) => m.system);
    const onNote = await tool(agentOf(maya), "react", {
      ref,
      msgId: notes.at(-1)?.msgId as string,
      emoji: "👀",
    });
    expect(onNote.isError).toBe(true);
    expect(onNote.text).toBe("System notes take no reactions. React to a message a person wrote.");
    mSock.ws.close();
  });
});

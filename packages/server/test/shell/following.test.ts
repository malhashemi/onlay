// Following a thread, end to end through the real edge, Durable Object and
// MCP: the tester's thread (Maya tags Daniel; Daniel answers; Sara answers
// untagged; Maya writes again) reaches Daniel and Sara, opening it clears it
// for the person alone, an agent's read never does, and someone who stopped
// following is not told about the next message.
import type { InboxResponse } from "@onlay/protocol";
import { describe, expect, test } from "vitest";
import { call, devSignIn, seedWorkspace, type Who } from "../support/client";
import { agentOf, openSpaceSocket, PAGE, type Rpc, tool, until } from "../support/mcp";

async function reply(who: Who, space: string, id: string, body: Rpc): Promise<string> {
  const res = await call(who, "POST", `/s/${space}/interaction/${id}/reply`, { body }, "extension");
  expect(res.status).toBe(200);
  return ((await res.json()) as { msgId: string }).msgId;
}

async function reasons(who: Who, id: string): Promise<string[]> {
  const inbox = (await (await call(who, "GET", "/api/inbox")).json()) as InboxResponse;
  return inbox.needsYou.filter((r) => r.interactionId === id).map((r) => r.because ?? "");
}

describe("following a thread", () => {
  test("every follower hears a new message; opening clears it; stopping following stops it", async () => {
    const maya = await devSignIn(undefined, "Maya");
    const daniel = await devSignIn(undefined, "Daniel");
    const sara = await devSignIn(undefined, "Sara");
    const { id: space } = await seedWorkspace([maya], [daniel, sara]);
    const created = await call(
      maya,
      "POST",
      `/s/${space}/interaction`,
      {
        kind: "comment",
        url: PAGE,
        anchor: { level: "element", selector: "main > h1", snippet: "Pricing" },
        body: { text: "@Daniel look", tokens: [{ t: "actor", actorId: daniel.person.id }] },
      },
      "extension",
    );
    expect(created.status).toBe(200);
    const id = ((await created.json()) as { interactionId: string }).interactionId;
    await reply(daniel, space, id, { text: "on it" });
    await reply(sara, space, id, { text: "me too" });
    // Each has read what was there (a notice goes out when an Inbox entry appears).
    await call(daniel, "GET", `/s/${space}/interaction/${id}`);
    await call(sara, "GET", `/s/${space}/interaction/${id}`);

    const dSock = await openSpaceSocket(daniel, space);
    const sSock = await openSpaceSocket(sara, space);
    const msgId = await reply(maya, space, id, { text: "one more" });
    for (const sock of [dSock, sSock]) {
      await until(() => sock.frames.some((f) => f.type === "notify"));
      expect(sock.frames.find((f) => f.type === "notify")).toMatchObject({
        interactionId: id,
        because: "thread-reply",
        msgId,
        fromActorId: maya.person.id,
        title: "Maya replied",
      });
    }
    expect(await reasons(daniel, id)).toEqual(["thread-reply"]);
    expect(await reasons(sara, id)).toEqual(["thread-reply"]);

    // Sara's agent reads it through MCP: still a new reply for Sara.
    const read = await tool(agentOf(sara), "read", { ref: `${space}/${id}` });
    expect(read.isError).toBe(false);
    expect(await reasons(sara, id)).toEqual(["thread-reply"]);

    // Daniel opens it in the web app: cleared for Daniel alone.
    const opened = await call(daniel, "GET", `/s/${space}/interaction/${id}`);
    expect(((await opened.json()) as Rpc).following).toBe(true);
    expect(await reasons(daniel, id)).toEqual([]);
    expect(await reasons(sara, id)).toEqual(["thread-reply"]);

    // Sara stops following; Maya's next message reaches Daniel and not Sara.
    const off = await call(sara, "POST", `/s/${space}/interaction/${id}/follow`, {
      following: false,
    });
    expect(off.status).toBe(200);
    await call(sara, "GET", `/s/${space}/interaction/${id}`);
    const sNotified = sSock.frames.filter((f) => f.type === "notify").length;
    const dNotified = dSock.frames.filter((f) => f.type === "notify").length;
    await reply(maya, space, id, { text: "last one" });
    await until(() => dSock.frames.filter((f) => f.type === "notify").length > dNotified);
    expect(sSock.frames.filter((f) => f.type === "notify")).toHaveLength(sNotified);
    expect(await reasons(sara, id)).toEqual([]);
    expect(await reasons(daniel, id)).toEqual(["thread-reply"]);
    // Daniel's page frames never carry Sara's choice.
    for (const f of dSock.frames.filter((x) => x.type === "interactions-state"))
      expect(f.notFollowing ?? []).toEqual([]);
    dSock.ws.close();
    sSock.ws.close();
  });
});

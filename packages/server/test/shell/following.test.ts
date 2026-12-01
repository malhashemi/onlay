// Following a thread, end to end through the real edge, Durable Object and
// MCP: the tester's thread (Maya tags Daniel; Daniel answers; Sara answers
// untagged; Maya writes again) reaches Daniel and Sara, opening it clears it
// for the person alone, an agent's read never does, and someone who stopped
// following is not told about the next message.

import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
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

  test("a member who leaves takes their seen marks and follow choices with them, in the space's own storage", async () => {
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
        body: { text: "look" },
      },
      "extension",
    );
    const id = ((await created.json()) as { interactionId: string }).interactionId;
    await reply(sara, space, id, { text: "seen it" });
    await reply(maya, space, id, { text: "more" });
    await call(sara, "GET", `/s/${space}/interaction/${id}`);
    await call(sara, "POST", `/s/${space}/interaction/${id}/follow`, { following: false });
    const rows = async () => {
      const stub = env.SPACE.get(env.SPACE.idFromName(space));
      return runInDurableObject(stub, (_instance, state) => {
        const events = state.storage.sql
          .exec(
            "SELECT COUNT(*) AS n FROM events WHERE entity = 'interaction' AND k IN ('int-seen', 'int-follow') AND json_extract(payload, '$.personId') = ?",
            sara.person.id,
          )
          .one().n as number;
        const json = state.storage.sql.exec("SELECT json FROM interactions WHERE id = ?", id).one()
          .json as string;
        return { events, json };
      });
    };
    const before = await rows();
    expect(before.events).toBe(2);
    expect(before.json).toContain(sara.person.id);
    const removed = await call(
      maya,
      "DELETE",
      `/api/workspaces/${space}/members/${sara.person.id}`,
    );
    expect(removed.status).toBe(204);
    // The space hears of it through the outbox, right after the change commits.
    let after = await rows();
    for (let i = 0; i < 50 && after.events > 0; i++) {
      await new Promise((r) => setTimeout(r, 20));
      after = await rows();
    }
    expect(after.events).toBe(0);
    const s = JSON.parse(after.json) as {
      seenUpTo?: Record<string, number>;
      unfollowed?: string[];
    };
    expect(s.seenUpTo?.[sara.person.id]).toBeUndefined();
    expect(s.unfollowed ?? []).not.toContain(sara.person.id);
  });
});

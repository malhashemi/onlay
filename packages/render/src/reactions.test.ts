import { describe, expect, test } from "bun:test";
import type { RawThreadMsg } from "@onlay/protocol";
import { agentReactionChips } from "./reactions";

describe("an agent's reaction chip", () => {
  test("says whose agent, keeps the emoji in its name, and is never its person's own", () => {
    const names: Record<string, string> = { me: "Ada", bea: "Bea" };
    const msg: RawThreadMsg = {
      msgId: "m1",
      authorId: "bea",
      body: { text: "x" },
      ts: 0,
      reactions: { "👀": ["me"] },
      agentReactions: { "👀": ["me", "bea"], "✅": ["bea"] },
    };
    expect(agentReactionChips(msg, "me", (id) => names[id] ?? "Someone")).toEqual([
      { emoji: "👀", personId: "me", tooltip: "Your agent", label: "Your agent reacted with 👀" },
      {
        emoji: "👀",
        personId: "bea",
        tooltip: "Bea's agent",
        label: "Bea's agent reacted with 👀",
      },
      {
        emoji: "✅",
        personId: "bea",
        tooltip: "Bea's agent",
        label: "Bea's agent reacted with ✅",
      },
    ]);
    const none: RawThreadMsg = { msgId: "m2", authorId: "bea", body: { text: "" }, ts: 0 };
    expect(agentReactionChips(none, "me", () => "")).toEqual([]);
  });
});

describe("a reaction named like an inherited property", () => {
  test("toggles and reads as its own key", async () => {
    const { applyLocalReaction } = await import("./reactions");
    const m: RawThreadMsg = {
      msgId: "m1",
      authorId: "bea",
      body: { text: "x" },
      ts: 0,
      reactions: { "👍": ["bea"] },
    };
    applyLocalReaction(m, "toString", "me", true);
    expect(m.reactions).toEqual({ "👍": ["bea"], toString: ["me"] });
    applyLocalReaction(m, "valueOf", "me", false);
    expect(m.reactions).toEqual({ "👍": ["bea"], toString: ["me"] });
  });
});

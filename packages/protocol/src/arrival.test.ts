import { describe, expect, test } from "bun:test";
import { arrivalFallbackBody, arrivalHeadline, headlineParts } from "./arrival";

describe("a reaction's words", () => {
  test("names the person and what they did, whoever wrote the message", () => {
    expect(
      arrivalHeadline({ because: "reaction", name: "Bea", kind: "comment", emoji: "👍" }),
    ).toBe("Bea reacted with 👍");
    // The same words when the reader's agent wrote the message.
    expect(
      arrivalHeadline({ because: "reaction", name: "Bea", kind: "change", emoji: "🎉", own: true }),
    ).toBe("Bea reacted with 🎉");
  });

  test("with no text to quote, the body opens the thread", () => {
    expect(arrivalFallbackBody("reaction")).toBe("Open the thread in Onlay.");
  });

  test("cut for length, the name gives way and ` reacted with {emoji}` stays whole", () => {
    expect(headlineParts("Bea reacted with 👍", "reaction")).toEqual({
      lead: "Bea",
      keep: " reacted with 👍",
    });
    // A name holding the same words: the last of them is the reaction's.
    expect(headlineParts("Al reacted with you reacted with 👀", "reaction")).toEqual({
      lead: "Al reacted with you",
      keep: " reacted with 👀",
    });
    // Any other headline is one piece.
    expect(headlineParts("Bea replied", "thread-reply")).toEqual({ lead: "Bea replied", keep: "" });
  });
});

describe("an agent's reaction's words", () => {
  test("your own agent, or another person's, by the copywriter's strings", () => {
    expect(
      arrivalHeadline({
        because: "reaction",
        name: "Maya",
        kind: "comment",
        emoji: "👀",
        agent: true,
        own: true,
      }),
    ).toBe("Your agent reacted with 👀");
    expect(
      arrivalHeadline({
        because: "reaction",
        name: "Bea",
        kind: "comment",
        emoji: "👀",
        agent: true,
      }),
    ).toBe("Bea's agent reacted with 👀");
  });

  test("cut for length, the name gives way right before 's", () => {
    expect(headlineParts("Bea's agent reacted with 👀", "reaction", true)).toEqual({
      lead: "Bea",
      keep: "'s agent reacted with 👀",
    });
    expect(headlineParts("Your agent reacted with 👀", "reaction", true)).toEqual({
      lead: "Your agent",
      keep: " reacted with 👀",
    });
  });
});

describe("a reaction headline whose name holds a reaction phrase", () => {
  test("is cut at its own last phrase, the agent's only when it was an agent", () => {
    expect(headlineParts("Al's agent reacted with X reacted with 👀", "reaction")).toEqual({
      lead: "Al's agent reacted with X",
      keep: " reacted with 👀",
    });
    expect(headlineParts("Bo reacted with Y's agent reacted with 👀", "reaction", true)).toEqual({
      lead: "Bo reacted with Y",
      keep: "'s agent reacted with 👀",
    });
    expect(headlineParts("Your agent reacted with 👀", "reaction", true)).toEqual({
      lead: "Your agent",
      keep: " reacted with 👀",
    });
  });
});

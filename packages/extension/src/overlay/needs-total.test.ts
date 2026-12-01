import { describe, expect, test } from "bun:test";
import { needsTotalFrom } from "./needs-total";

const me = { generation: 2, personId: "p_me" };

describe("the orb's count", () => {
  test("taken for the person and account it was asked for", () => {
    expect(needsTotalFrom({ personId: "p_me", attention: {}, needsYouCount: 3 }, me, me)).toBe(3);
  });

  test("another person's answer, or none, leaves no count", () => {
    expect(
      needsTotalFrom({ personId: "p_other", attention: {}, needsYouCount: 3 }, me, me),
    ).toBeNull();
    expect(
      needsTotalFrom({ personId: "p_me", attention: null, needsYouCount: 3 }, me, me),
    ).toBeNull();
    expect(needsTotalFrom(undefined, me, me)).toBeNull();
  });

  test("an answer that lands after the account moved on changes nothing", () => {
    const res = { personId: "p_me", attention: {}, needsYouCount: 3 };
    expect(needsTotalFrom(res, me, { generation: 3, personId: "p_me" })).toBe("late");
    expect(needsTotalFrom(res, me, { generation: 2, personId: "p_new" })).toBe("late");
  });
});

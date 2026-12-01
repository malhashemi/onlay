// The reader's follow state, as their own frames and reads tell it, and the
// header control that changes it only on a trusted click, once the space has.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { createFollowStore, FOLLOW_COPY, followButton } from "./follow";

let win: Window | null = null;
beforeEach(() => {
  win = new Window({ url: "https://example.com/" });
  const g = globalThis as unknown as Record<string, unknown>;
  g.window = win;
  g.document = win.document;
});
afterEach(() => {
  win?.close();
  win = null;
});

const click = (el: HTMLElement, trusted = true) => {
  const e = new (win as Window).MouseEvent("click", { bubbles: true }) as unknown as Event;
  if (trusted) Object.defineProperty(e, "isTrusted", { value: true });
  el.dispatchEvent(e);
};

describe("follow store", () => {
  test("a thread the reader took part in follows unless their frame says otherwise", () => {
    const f = createFollowStore();
    f.noteFrame(
      [
        { id: "a", participants: ["me", "x"] },
        { id: "b", participants: ["me"] },
        { id: "c", participants: ["x"] },
      ],
      "me",
      ["b"],
    );
    expect(f.get("a")).toBe(true);
    expect(f.get("b")).toBe(false);
    expect(f.get("c")).toBeUndefined();
    f.clear();
    expect(f.get("a")).toBeUndefined();
  });
});

describe("follow control", () => {
  test("Unfollow, on a trusted click once the space took it; then Follow", async () => {
    let state: boolean | undefined = true;
    const said: string[] = [];
    const calls: boolean[] = [];
    const btn = followButton(
      {
        state: () => state,
        set: async (_id, _space, following) => {
          calls.push(following);
          state = following;
          return true;
        },
        say: (t) => said.push(t),
      },
      "a",
      "s",
    );
    if (!btn) throw new Error("no control");
    expect(btn.textContent).toBe(FOLLOW_COPY.unfollow);
    expect(btn.title).toBe(FOLLOW_COPY.unfollowTitle);
    click(btn, false);
    expect(calls).toEqual([]);
    click(btn);
    await Promise.resolve();
    await Promise.resolve();
    expect(calls).toEqual([false]);
    expect(btn.textContent).toBe(FOLLOW_COPY.follow);
    expect(said).toEqual([FOLLOW_COPY.unfollowed]);
  });

  test("no control for someone who never took part; a refusal keeps the label and says so", async () => {
    const said: string[] = [];
    const none = followButton(
      { state: () => undefined, set: async () => true, say: () => {} },
      "a",
      "s",
    );
    expect(none).toBeNull();
    const btn = followButton(
      { state: () => false, set: async () => false, say: (t) => said.push(t) },
      "a",
      "s",
    );
    if (!btn) throw new Error("no control");
    click(btn);
    await Promise.resolve();
    await Promise.resolve();
    expect(btn.textContent).toBe(FOLLOW_COPY.follow);
    expect(said).toEqual([FOLLOW_COPY.failed]);
  });
});

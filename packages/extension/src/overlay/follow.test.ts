// The reader's follow state, as their own frames and reads tell it, and the
// header control that changes it only on a trusted click, once the space has.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { createFollowStore, FOLLOW_COPY, followButton, toggleFollow } from "./follow";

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
  test("a frame keeps current what a read by id said, never more", () => {
    const f = createFollowStore();
    // What reads by id said.
    for (const id of ["a", "b", "c", "d"]) f.set(id, true);
    f.noteFrame(
      [
        { id: "a", kind: "comment", participants: ["me", "x"] },
        { id: "b", kind: "change", participants: ["me"] },
        { id: "c", kind: "comment", participants: ["x"] },
        { id: "d", kind: "ask", participants: ["me"] },
      ],
      "me",
      ["b"],
    );
    expect(f.get("a")).toBe(true);
    expect(f.get("b")).toBe(false);
    expect(f.get("c")).toBeUndefined();
    // An Ask is not followed: no control.
    expect(f.get("d")).toBeUndefined();
    // A frame that could not say leaves each thread unknown, never "followed".
    f.noteFrame([{ id: "b", kind: "change", participants: ["me"] }], "me", undefined, true);
    expect(f.get("b")).toBeUndefined();
    // An older server's frame (no list) changes nothing, and never makes a control appear.
    f.set("a", false);
    f.noteFrame([{ id: "a", kind: "comment", participants: ["me"] }], "me", undefined);
    expect(f.get("a")).toBe(false);
    f.noteFrame([{ id: "z", kind: "comment", participants: ["me"] }], "me", []);
    expect(f.get("z")).toBeUndefined();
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
        say: (t, tone) => said.push(tone ? `${tone}: ${t}` : t),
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
      {
        state: () => false,
        set: async () => false,
        say: (t, tone) => said.push(tone ? `${tone}: ${t}` : t),
      },
      "a",
      "s",
    );
    if (!btn) throw new Error("no control");
    click(btn);
    await Promise.resolve();
    await Promise.resolve();
    expect(btn.textContent).toBe(FOLLOW_COPY.follow);
    // A refusal is said as a problem.
    expect(said).toEqual([`problem: ${FOLLOW_COPY.failed}`]);
  });
});

describe("one truth per thread", () => {
  test("a change that lands after the control moved on to another thread leaves it as it is", async () => {
    const state = new Map<string, boolean>([
      ["a", true],
      ["b", true],
    ]);
    let land: (ok: boolean) => void = () => {};
    const deps = {
      state: (id: string) => state.get(id),
      set: (id: string, _s: string, following: boolean) =>
        new Promise<boolean>((resolve) => {
          land = (ok) => {
            if (ok) state.set(id, following);
            resolve(ok);
          };
        }),
      say: () => {},
    };
    // One long-lived control, showing thread A, clicked.
    const btn = document.createElement("button") as unknown as HTMLButtonElement;
    btn.dataset.following = "true";
    let showing = "a";
    const repaint = () => {
      btn.dataset.following = String(state.get(showing));
    };
    toggleFollow(deps, btn, "a", "s", repaint);
    // It now shows thread B, and A's change lands.
    showing = "b";
    repaint();
    land(true);
    await Promise.resolve();
    await Promise.resolve();
    expect(state.get("a")).toBe(false);
    expect(btn.dataset.following).toBe("true");
  });

  test("the control reads the store when clicked, not its own label", async () => {
    const state = new Map<string, boolean>([["a", true]]);
    const sent: boolean[] = [];
    const btn = followButton(
      {
        state: (id) => state.get(id),
        set: async (id, _s, following) => {
          sent.push(following);
          state.set(id, following);
          return true;
        },
        say: () => {},
      },
      "a",
      "s",
    );
    if (!btn) throw new Error("no control");
    // A mention made the person follow again while the control showed "Follow".
    btn.dataset.following = "false";
    click(btn);
    await Promise.resolve();
    await Promise.resolve();
    expect(sent).toEqual([false]);
  });
});

// The overlay's one notice: a line in the arrival card's own look, rising out
// of the launcher bubble by the card's placement rule, said once politely,
// never focused or clickable, gone after its time; a problem is marked by the
// danger rule on its edge; with a card up it sits on the card's far side.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { createNotice, NOTICE_MS } from "./notice";

let win: Window | null = null;
const KEYS = ["window", "document", "Element", "HTMLElement", "Node", "Event"] as const;
const saved: Record<string, PropertyDescriptor | undefined> = {};
beforeEach(() => {
  win = new Window({ url: "https://example.com/pricing", width: 1280, height: 800 });
  const g = globalThis as unknown as Record<string, unknown>;
  for (const k of KEYS) saved[k] = Object.getOwnPropertyDescriptor(globalThis, k);
  g.window = win;
  g.document = win.document;
  g.Element = win.Element;
  g.HTMLElement = win.HTMLElement;
  g.Node = win.Node;
  g.Event = win.Event;
});
afterEach(() => {
  win?.happyDOM.abort();
  win?.close();
  win = null;
  const g = globalThis as unknown as Record<string, unknown>;
  for (const k of KEYS) {
    const d = saved[k];
    if (d) Object.defineProperty(globalThis, k, d);
    else delete g[k];
  }
});

const S = 46;
const at = (left: number, top: number) => ({ left, top, right: left + S, bottom: top + S });

function rig(opts: { orb?: ReturnType<typeof at> | null; card?: DOMRect | null } = {}) {
  let clock = 0;
  const timers: Array<{ fn: () => void; at: number; id: number }> = [];
  let next = 1;
  let orb = opts.orb === undefined ? at(1280 - 18 - S, 800 - 18 - S) : opts.orb;
  let card = opts.card ?? null;
  const notice = createNotice({
    anchor: () => (orb ? ({ ...orb, width: S, height: S } as DOMRect) : null),
    card: () => card,
    setTimer: (fn, ms) => {
      const id = next++;
      timers.push({ fn, at: clock + ms, id });
      return id;
    },
    clearTimer: (h) => {
      const i = timers.findIndex((t) => t.id === h);
      if (i >= 0) timers.splice(i, 1);
    },
    now: () => clock,
  });
  document.body.append(notice.live, notice.element);
  const advance = (ms: number) => {
    clock += ms;
    for (const t of [...timers]) {
      if (t.at <= clock) {
        timers.splice(timers.indexOf(t), 1);
        t.fn();
      }
    }
  };
  return {
    notice,
    advance,
    moveOrb: (o: ReturnType<typeof at> | null) => {
      orb = o;
    },
    setCard: (c: DOMRect | null) => {
      card = c;
    },
  };
}

const box = (el: HTMLElement) => ({
  left: Number.parseInt(el.style.left, 10),
  top: Number.parseInt(el.style.top, 10),
});

describe("the notice", () => {
  test("one line of text, said once politely; no buttons, no face, never focused", () => {
    const r = rig();
    const before = document.activeElement;
    r.notice.say("Copied. Paste it into your agent's session.");
    const el = r.notice.element;
    expect(el.hidden).toBe(false);
    expect(el.textContent).toBe("Copied. Paste it into your agent's session.");
    expect(el.querySelector("button, .avatar, a, input")).toBeNull();
    expect(el.classList.contains("problem")).toBe(false);
    expect(r.notice.live.getAttribute("role")).toBe("status");
    expect(r.notice.live.getAttribute("aria-live")).toBe("polite");
    expect(r.notice.live.textContent).toBe("Copied. Paste it into your agent's session.");
    expect(el.tabIndex).toBe(-1);
    expect(document.activeElement).toBe(before);
  });

  test("a problem is marked as one; the next plain notice is not", () => {
    const r = rig();
    r.notice.say("reaction not sent", undefined, "problem");
    expect(r.notice.element.classList.contains("problem")).toBe(true);
    r.notice.say("capturing a fresh look…");
    expect(r.notice.element.classList.contains("problem")).toBe(false);
  });

  test("gone after 4 seconds, or the time it was given; a new one starts its own time", () => {
    const r = rig();
    r.notice.say("first");
    expect(NOTICE_MS).toBe(4000);
    r.advance(3999);
    expect(r.notice.element.hidden).toBe(false);
    r.advance(1);
    expect(r.notice.element.hidden).toBe(true);
    expect(r.notice.live.textContent).toBe("");
    r.notice.say("updated — refresh", 8000);
    r.advance(4000);
    r.notice.say("again", 8000);
    r.advance(7999);
    expect(r.notice.element.textContent).toBe("again");
    r.advance(1);
    expect(r.notice.element.hidden).toBe(true);
  });

  test("rises out of the bubble by the card's rule: above one at the bottom, below one at the top", () => {
    const r = rig();
    r.notice.say("Pick a block");
    const bottom = at(1280 - 18 - S, 800 - 18 - S);
    expect(box(r.notice.element).top).toBeLessThan(bottom.top);
    expect(r.notice.element.dataset.rise).toBe("up");
    r.moveOrb(at(600, 0));
    r.notice.say("Pick a block");
    expect(box(r.notice.element).top).toBeGreaterThanOrEqual(S);
    expect(r.notice.element.dataset.rise).toBe("down");
  });

  test("with no room clear of the card, it waits for the card to go, then shows for its whole time", () => {
    (win as Window).happyDOM.setViewport({ width: 330, height: 140 });
    const orb = at(142, 47);
    const card = { left: 10, top: 0, right: 330, bottom: 106, width: 320, height: 106 } as DOMRect;
    const r = rig({ orb, card });
    r.notice.say("reaction not sent", undefined, "problem");
    // Said politely at once; not drawn over the card.
    expect(r.notice.live.textContent).toBe("reaction not sent");
    expect(r.notice.element.style.visibility).toBe("hidden");
    r.advance(10_000);
    expect(r.notice.element.hidden).toBe(false);
    // The card goes: it shows, for its own 4 seconds from then.
    r.setCard(null);
    r.notice.place();
    expect(r.notice.element.style.visibility).toBe("");
    r.advance(3999);
    expect(r.notice.element.hidden).toBe(false);
    r.advance(1);
    expect(r.notice.element.hidden).toBe(true);
  });

  test("its time runs only while it is shown: a card that takes its room pauses it", () => {
    (win as Window).happyDOM.setViewport({ width: 330, height: 140 });
    const orb = at(142, 47);
    const card = { left: 10, top: 0, right: 330, bottom: 106, width: 320, height: 106 } as DOMRect;
    const r = rig({ orb });
    r.notice.say("capturing a fresh look…");
    r.advance(1000);
    // A card arrives and takes its room: it waits, its time paused.
    r.setCard(card);
    r.notice.place();
    expect(r.notice.element.style.visibility).toBe("hidden");
    r.advance(20_000);
    expect(r.notice.element.hidden).toBe(false);
    // The card goes: the 3 seconds it had left.
    r.setCard(null);
    r.notice.place();
    expect(r.notice.element.style.visibility).toBe("");
    r.advance(2999);
    expect(r.notice.element.hidden).toBe(false);
    r.advance(1);
    expect(r.notice.element.hidden).toBe(true);
  });

  test("it places itself again when the window changes size, in any frame", () => {
    const r = rig({ orb: null });
    r.notice.say("block HTML copied (12 chars)");
    const before = Number.parseInt(r.notice.element.style.top, 10);
    (win as Window).happyDOM.setViewport({ width: 600, height: 400 });
    window.dispatchEvent(new (win as Window).Event("resize") as unknown as Event);
    const after = Number.parseInt(r.notice.element.style.top, 10);
    expect(after).toBeLessThan(before);
    expect(after + 40).toBeLessThanOrEqual(400);
  });

  test("with no bubble on screen, the card's own corner", () => {
    const r = rig({ orb: null });
    r.notice.say("block HTML copied (12 chars)");
    const p = box(r.notice.element);
    expect(p.top).toBeGreaterThan(400);
    expect(p.left).toBeGreaterThan(600);
    expect(r.notice.element.dataset.rise).toBe("up");
  });
});

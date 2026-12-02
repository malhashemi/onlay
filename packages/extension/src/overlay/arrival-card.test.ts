// The arrival card: who and what, the first line as text, where, Open and a
// dismiss, "and N more"; 8 seconds that wait while the pointer or focus is on
// it; Escape inside dismisses; it never takes focus; it stays on screen.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import {
  ARRIVAL_MS,
  type ArrivalItem,
  arrivalSpoken,
  arrivalWhere,
  createArrivalCard,
  parseArrivalItems,
  placeArrival,
} from "./arrival-card";

let win: Window | null = null;
const KEYS = ["window", "document", "Element", "HTMLElement", "Node", "Event"] as const;
const saved: Record<string, PropertyDescriptor | undefined> = {};
beforeEach(() => {
  win = new Window({ url: "https://example.com/pricing", width: 1200, height: 800 });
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
  win?.happyDOM.cancelAsync();
  win?.close();
  win = null;
  const g = globalThis as unknown as Record<string, unknown>;
  for (const k of KEYS) {
    const d = saved[k];
    if (d) Object.defineProperty(globalThis, k, d);
    else delete g[k];
  }
});

const item = (over: Partial<ArrivalItem> = {}): ArrivalItem => ({
  spaceId: "s1",
  interactionId: "i1",
  kind: "comment",
  title: "Maya replied",
  body: "Monthly reads better.\nsecond line <b>not markup</b>",
  url: "https://acme.example/pricing",
  fromActorId: "p_maya",
  msgId: "m4",
  because: "thread-reply",
  ...over,
});

function rig() {
  let clock = 0;
  const timers: Array<{ fn: () => void; at: number; id: number }> = [];
  let next = 1;
  const opened: ArrivalItem[] = [];
  let inbox = 0;
  const card = createArrivalCard({
    person: () => ({ id: "p_maya", name: "Maya", initials: "M", tint: "#336699" }) as never,
    where: () => ({ shown: "acme.example/pricing", spoken: "acme.example/pricing" }),
    anchor: () =>
      ({ left: 1130, top: 730, right: 1176, bottom: 776, width: 46, height: 46 }) as DOMRect,
    open: (i) => opened.push(i),
    openInbox: () => {
      inbox += 1;
    },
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
  document.body.append(card.live, card.element);
  const advance = (ms: number) => {
    clock += ms;
    for (const t of [...timers]) {
      if (t.at <= clock) {
        timers.splice(timers.indexOf(t), 1);
        t.fn();
      }
    }
  };
  return { card, opened, inbox: () => inbox, advance };
}

const fire = (el: Element, type: string, init: Record<string, unknown> = {}, trusted = true) => {
  const W = win as Window;
  const e = (type === "keydown"
    ? new W.KeyboardEvent(type, { bubbles: true, ...init })
    : type.startsWith("focus")
      ? new W.FocusEvent(type, { bubbles: true, ...init })
      : new W.MouseEvent(type, { bubbles: true, ...init })) as unknown as Event;
  if (trusted) Object.defineProperty(e, "isTrusted", { value: true });
  el.dispatchEvent(e);
};

describe("the arrival card", () => {
  test("says who and what, the first line as text, and where; never takes focus", () => {
    const r = rig();
    const before = document.activeElement;
    expect(r.card.show({ newest: item(), more: 0 })).toBe(true);
    const el = r.card.element;
    expect(el.style.display).toBe("flex");
    expect(el.querySelector(".arrival-title")?.textContent).toBe("Maya replied");
    // The reason's icon beside the headline, named by its words.
    const icon = el.querySelector(".arrival-head .reason-icon");
    expect(icon?.getAttribute("aria-label")).toBe("new reply");
    expect(el.querySelector(".arrival-line")?.textContent).toBe("Monthly reads better.");
    expect(el.querySelector(".arrival-where")?.textContent).toBe("acme.example/pricing");
    expect(el.querySelector("b")).toBeNull();
    expect(el.querySelector(".arrival-more")).toBeNull();
    expect(document.activeElement).toBe(before);
    expect(r.card.live.textContent).toBe(
      "Onlay: Maya replied. Monthly reads better. acme.example/pricing.",
    );
  });

  test("leaves after 8 seconds", () => {
    const r = rig();
    r.card.show({ newest: item(), more: 0 });
    r.advance(ARRIVAL_MS - 1);
    expect(r.card.isShown()).toBe(true);
    r.advance(1);
    expect(r.card.isShown()).toBe(false);
    expect(r.card.live.textContent).toBe("");
  });

  test("the countdown waits while the pointer is over it or focus is inside it", () => {
    const r = rig();
    r.card.show({ newest: item(), more: 0 });
    r.advance(3000);
    fire(r.card.element, "pointerenter");
    expect(r.card.paused()).toBe(true);
    r.advance(20_000);
    expect(r.card.isShown()).toBe(true);
    fire(r.card.element, "pointerleave");
    expect(r.card.remaining()).toBe(5000);
    const x = r.card.element.querySelector(".arrival-x") as HTMLElement;
    fire(x, "focusin");
    r.advance(20_000);
    expect(r.card.isShown()).toBe(true);
    fire(x, "focusout", { relatedTarget: null });
    r.advance(5000);
    expect(r.card.isShown()).toBe(false);
  });

  test("Open opens the thread; and N more opens the Inbox; only trusted clicks", () => {
    const r = rig();
    r.card.show({ newest: item(), more: 2 });
    const more = r.card.element.querySelector(".arrival-more") as HTMLElement;
    expect(more.textContent).toBe("and 2 more threads in Inbox");
    const open = r.card.element.querySelector(".arrival-actions .btn") as HTMLElement;
    fire(open, "click", {}, false);
    expect(r.opened).toEqual([]);
    fire(more, "click");
    expect(r.inbox()).toBe(1);
    expect(r.card.isShown()).toBe(false);
    r.card.show({ newest: item(), more: 1 });
    expect(r.card.element.querySelector(".arrival-more")?.textContent).toBe(
      "and 1 more thread in Inbox",
    );
    fire(r.card.element.querySelector(".arrival-actions .btn") as HTMLElement, "click");
    expect(r.opened.map((i) => i.interactionId)).toEqual(["i1"]);
  });

  test("Escape inside it, or the dismiss control, closes it", () => {
    const r = rig();
    r.card.show({ newest: item(), more: 0 });
    fire(r.card.element.querySelector(".arrival-x") as HTMLElement, "keydown", { key: "Escape" });
    expect(r.card.isShown()).toBe(false);
    r.card.show({ newest: item(), more: 0 });
    const x = r.card.element.querySelector(".arrival-x") as HTMLElement;
    expect(x.getAttribute("aria-label")).toBe("Dismiss");
    fire(x, "click");
    expect(r.card.isShown()).toBe(false);
  });
});

describe("where it goes and what it says", () => {
  test("above the orb when it fits, aligned with its nearer edge, else below or beside", () => {
    const orb = { left: 1130, top: 730, right: 1176, bottom: 776 };
    expect(placeArrival(orb, 320, 120, 1200, 800)).toEqual({ left: 856, top: 600, rise: "up" });
    const topLeft = { left: 10, top: 10, right: 56, bottom: 56 };
    expect(placeArrival(topLeft, 320, 120, 1200, 800)).toEqual({
      left: 10,
      top: 66,
      rise: "down",
    });
    const tiny = placeArrival({ left: 600, top: 40, right: 646, bottom: 86 }, 320, 120, 700, 140);
    expect(tiny.left + 320).toBeLessThanOrEqual(700 - 8);
    expect(tiny.top).toBeGreaterThanOrEqual(8);
    expect(tiny.rise).toBe("left");
  });

  // The bubble dragged anywhere: the card is wholly on screen, never over the
  // bubble, and rises from the bubble's side of it (down from a bubble at the top).
  const VW = 1280;
  const VH = 800;
  const S = 46;
  const at = (left: number, top: number) => ({ left, top, right: left + S, bottom: top + S });
  const spots = {
    "top-left": { orb: at(0, 0), rise: "down" },
    "top-right": { orb: at(VW - S, 0), rise: "down" },
    "top centre": { orb: at(VW / 2 - S / 2, 0), rise: "down" },
    "bottom-left": { orb: at(0, VH - S), rise: "up" },
    "bottom-right": { orb: at(VW - S, VH - S), rise: "up" },
    "bottom centre": { orb: at(VW / 2 - S / 2, VH - S), rise: "up" },
    "left edge": { orb: at(0, VH / 2 - S / 2), rise: "up" },
    "right edge": { orb: at(VW - S, VH / 2 - S / 2), rise: "up" },
  } as const;
  for (const [name, spot] of Object.entries(spots)) {
    for (const h of [120, 240]) {
      test(`a bubble at the ${name}: a ${h}px card is on screen, clear of it, rising ${spot.rise}`, () => {
        const p = placeArrival(spot.orb, 320, h, VW, VH);
        expect(p.left).toBeGreaterThanOrEqual(0);
        expect(p.top).toBeGreaterThanOrEqual(0);
        expect(p.left + 320).toBeLessThanOrEqual(VW);
        expect(p.top + h).toBeLessThanOrEqual(VH);
        const clear =
          p.left + 320 <= spot.orb.left ||
          p.left >= spot.orb.right ||
          p.top + h <= spot.orb.top ||
          p.top >= spot.orb.bottom;
        expect(clear).toBe(true);
        expect(p.rise).toBe(spot.rise);
      });
    }
  }

  test("too short for above or below: beside the bubble, sliding out of it", () => {
    const left = placeArrival(at(0, 40), 320, 120, 900, 140);
    expect(left.rise).toBe("right");
    expect(left.left).toBeGreaterThanOrEqual(S);
    const right = placeArrival(at(900 - S, 40), 320, 120, 900, 140);
    expect(right.rise).toBe("left");
    expect(right.left + 320).toBeLessThanOrEqual(900 - S);
  });

  test("the card itself rises from the bubble: down from one at the top, up from one at the bottom", () => {
    let orb = at(VW / 2 - S / 2, 0);
    const card = createArrivalCard({
      person: () => ({ id: "p", name: "Maya", initials: "M", tint: "#336699" }) as never,
      where: () => ({ shown: "", spoken: "" }),
      anchor: () => ({ ...orb, width: S, height: S }) as DOMRect,
      open: () => {},
      openInbox: () => {},
      setTimer: () => 0,
      clearTimer: () => {},
    });
    document.body.append(card.live, card.element);
    (win as Window).happyDOM.setViewport({ width: VW, height: VH });
    card.show({ newest: item(), more: 0 });
    expect(card.element.dataset.rise).toBe("down");
    expect(Number.parseInt(card.element.style.top, 10)).toBeGreaterThanOrEqual(S);
    orb = at(VW - S, VH - S);
    card.place();
    expect(card.element.dataset.rise).toBe("up");
    expect(Number.parseInt(card.element.style.top, 10)).toBeLessThan(VH - S);
  });

  test("where: this page, another page, a page-less thread, with several spaces", () => {
    const one = { multiSpace: false, spaceName: "Acme" };
    expect(arrivalWhere(item(), { ...one, onThisPage: true }).shown).toBe("on this page");
    expect(arrivalWhere(item(), { ...one, onThisPage: false }).shown).toBe("acme.example/pricing");
    expect(arrivalWhere({}, { ...one, onThisPage: false }).shown).toBe("Inbox");
    const many = { multiSpace: true, spaceName: "Acme" };
    expect(arrivalWhere(item(), { ...many, onThisPage: false })).toEqual({
      shown: "Acme · acme.example/pricing",
      spoken: "Acme, acme.example/pricing",
    });
    expect(arrivalWhere({}, { ...many, onThisPage: false }).shown).toBe("Acme");
  });

  test("the spoken line, and malformed arrivals left out", () => {
    expect(arrivalSpoken("Maya replied", "", "on this page", 3)).toBe(
      "Onlay: Maya replied. on this page. And 3 more threads in Inbox.",
    );
    expect(parseArrivalItems([{ spaceId: "s" }, item(), "x"]).map((i) => i.msgId)).toEqual(["m4"]);
  });
});

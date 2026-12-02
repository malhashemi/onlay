// The arrival card: who and what, the first line as text, where, Open and a
// dismiss, "and N more"; 8 seconds that wait while the pointer or focus is on
// it; Escape inside dismisses; it never takes focus; it stays on screen.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import {
  ARRIVAL_MS,
  type ArrivalItem,
  arrivalBreathes,
  arrivalSpoken,
  arrivalWhere,
  createArrivalCard,
  parseArrivalItems,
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

  test("a reaction: its icon, and a name cut before ` reacted with {emoji}` ever is", () => {
    const r = rig();
    r.card.show({
      newest: item({ because: "reaction", title: "Bea reacted with 👍", fromActorId: "p_bea" }),
      more: 0,
    });
    const el = r.card.element;
    expect(el.querySelector(".arrival-head .reason-icon")?.getAttribute("aria-label")).toBe(
      "new reaction",
    );
    expect(el.querySelector(".arrival-title")?.textContent).toBe("Bea reacted with 👍");
    expect(el.querySelector(".arrival-title .arrival-name")?.textContent).toBe("Bea");
    expect(el.querySelector(".arrival-title .arrival-keep")?.textContent).toBe(" reacted with 👍");
    // Any other headline is one piece.
    r.card.show({ newest: item(), more: 0 });
    expect(el.querySelector(".arrival-keep")).toBeNull();
  });

  test("going, it says so once (a waiting notice may show then)", () => {
    let gone = 0;
    const card = createArrivalCard({
      person: () => ({ id: "p", name: "Maya", initials: "M", tint: "#336699" }) as never,
      where: () => ({ shown: "", spoken: "" }),
      anchor: () => null,
      open: () => {},
      openInbox: () => {},
      onGone: () => {
        gone++;
      },
      setTimer: () => 0,
      clearTimer: () => {},
    });
    document.body.append(card.live, card.element);
    card.dismiss();
    expect(gone).toBe(0);
    card.show({ newest: item(), more: 0 });
    card.dismiss();
    expect(gone).toBe(1);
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
  const VW = 1280;
  const VH = 800;
  const S = 46;
  const at = (left: number, top: number) => ({ left, top, right: left + S, bottom: top + S });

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

describe("the bubble's breath", () => {
  test("an arrival that needs the person breathes; a batch of reactions alone, which needs nothing, does not", () => {
    expect(arrivalBreathes({ newest: item(), more: 0 })).toBe(true);
    expect(arrivalBreathes({ newest: item({ because: "reaction" }), more: 0, quiet: true })).toBe(
      false,
    );
  });
});

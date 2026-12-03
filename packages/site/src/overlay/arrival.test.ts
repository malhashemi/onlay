// The landing page's arrival card behaves as the extension's: it rises from
// the launcher by the one placement rule, stays 8 seconds unless the pointer
// or focus holds it, never takes focus, is said once politely, and Escape or
// the dismiss takes it away; Open opens the thread.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { reasonMark } from "@onlay/render/interaction-view";
import { Window } from "happy-dom";
import { ARRIVAL_MS, type ArrivalCard, arrivalSpoken, createArrivalCard } from "./arrival";
import { useDocument } from "./dom";
import { ARRIVAL } from "./strings";

const g = globalThis as unknown as Record<string, unknown>;
const saved: Record<string, unknown> = {};
let win: Window;
beforeAll(() => {
  win = new Window({ url: "https://onlay.dev/", width: 1280, height: 800 });
  for (const name of ["document", "HTMLElement", "window"]) saved[name] = g[name];
  g.document = win.document;
  g.HTMLElement = win.HTMLElement;
  g.window = win;
  useDocument(win.document as unknown as Document);
});
afterAll(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete g[name];
    else g[name] = value;
  }
});

const VIEW = {
  title: "Your agent answered",
  because: "agent-answered",
  body: "Posted Variants for this headline.\nsecond line",
  where: "on this page",
};

let clock = 0;
let timers: Array<{ fn: () => void; at: number; live: boolean }> = [];
let card: ArrivalCard;
let gone = 0;
beforeEach(() => {
  clock = 0;
  timers = [];
  gone = 0;
  card = createArrivalCard({
    anchor: () => ({ left: 1216, top: 736, right: 1262, bottom: 782 }),
    onGone: () => gone++,
    now: () => clock,
    setTimer: (fn, ms) => {
      const t = { fn, at: clock + ms, live: true };
      timers.push(t);
      return t;
    },
    clearTimer: (t) => {
      (t as { live: boolean }).live = false;
    },
  });
  document.body.replaceChildren(card.live, card.element);
});

const advance = (ms: number): void => {
  clock += ms;
  for (const t of timers)
    if (t.live && t.at <= clock) {
      t.live = false;
      t.fn();
    }
};

describe("the arrival card", () => {
  test("rises above the launcher with the headline, the reason's icon, the first line and where", () => {
    let opened = 0;
    card.show(VIEW, () => opened++);
    const node = card.element;
    expect(node.hidden).toBe(false);
    expect(node.dataset.rise).toBe("up");
    expect(node.querySelector(".arrival-title")?.textContent).toBe("Your agent answered");
    expect(node.querySelector(".reason-icon")?.getAttribute("aria-label")).toBe(
      reasonMark("agent-answered")?.label as string,
    );
    expect(node.querySelector(".arrival-line")?.textContent).toBe(
      "Posted Variants for this headline.",
    );
    expect(node.querySelector(".arrival-where")?.textContent).toBe("on this page");
    expect(card.live.getAttribute("aria-live")).toBe("polite");
    expect(card.live.textContent).toBe(arrivalSpoken(VIEW));
    expect(card.live.textContent).toBe(
      "Onlay: Your agent answered. Posted Variants for this headline. on this page.",
    );
    // It never takes focus.
    expect(document.activeElement).toBe(document.body);
    const open = [...node.querySelectorAll("button")].find((b) => b.textContent === ARRIVAL.open);
    open?.click();
    expect(opened).toBe(1);
    expect(card.isShown()).toBe(false);
    expect(gone).toBe(1);
  });

  test("goes after 8 seconds, waiting while the pointer is over it", () => {
    card.show(VIEW, () => {});
    advance(3000);
    card.element.dispatchEvent(new win.Event("pointerenter") as unknown as Event);
    expect(card.paused()).toBe(true);
    advance(20_000);
    expect(card.isShown()).toBe(true);
    card.element.dispatchEvent(new win.Event("pointerleave") as unknown as Event);
    expect(card.remaining()).toBe(ARRIVAL_MS - 3000);
    advance(ARRIVAL_MS - 3000);
    expect(card.isShown()).toBe(false);
    expect(card.live.textContent).toBe("");
  });

  test("Escape inside it, or its dismiss, takes it away", () => {
    card.show(VIEW, () => {});
    card.element.dispatchEvent(
      new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true }) as unknown as Event,
    );
    expect(card.isShown()).toBe(false);
    card.show(VIEW, () => {});
    const x = card.element.querySelector(".arrival-x") as HTMLButtonElement;
    expect(x.getAttribute("aria-label")).toBe(ARRIVAL.dismiss);
    x.click();
    expect(card.isShown()).toBe(false);
  });
});

// The overlay's one way of telling the person something that has no other
// place on screen: an error, a hint for a mode just entered, a slow act's
// progress, or a confirmation of something that shows nothing (the
// clipboard). It speaks in the arrival card's language: the same surface,
// hairline border, radius, shadow and type, rising out of the launcher bubble
// by the card's own placement rule (`placeArrival`), and with a card up it
// sits on the card's far side from the bubble. One line of text (it may
// wrap), no buttons, no face; a problem carries the danger rule on its edge.
// It is said once in a polite live region, never takes focus, lets the
// pointer through and goes after its time. Text only ever goes into text nodes.
import { placeNotice } from "@onlay/render/arrival-place";
import { el } from "./dom";

/** How long a notice stays, unless its caller asks for longer. */
export const NOTICE_MS = 4000;
const MAX_CHARS = 400;

/** A notice that says something went wrong; anything else is a plain one. */
export type NoticeTone = "problem";

/** What every caller holds: say this, for this long, marked a problem or not. */
export type Toast = (text: string, ms?: number, tone?: NoticeTone) => void;

export interface NoticeDeps {
  /** The bubble's box, or null when it isn't on screen (a child frame). */
  anchor(): DOMRect | null;
  /** The arrival card's box while it is up. */
  card(): DOMRect | null;
  setTimer?(fn: () => void, ms: number): unknown;
  clearTimer?(handle: unknown): void;
}

export interface Notice {
  element: HTMLElement;
  /** The polite live region: mounted once, before anything is said in it. */
  live: HTMLElement;
  say: Toast;
  /** Place it again (the window changed size, a card came or went). */
  place(): void;
}

export function createNotice(deps: NoticeDeps): Notice {
  const setTimer = deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer =
    deps.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const element = el("div", "notice");
  element.hidden = true;
  element.tabIndex = -1;
  const live = el("div", "notice-live");
  live.setAttribute("role", "status");
  live.setAttribute("aria-live", "polite");
  live.setAttribute("aria-atomic", "true");
  let timer: unknown = null;
  /** Said, but waiting for the card to go: its time starts when it shows. */
  let waiting: number | null = null;

  function place(): void {
    if (element.hidden) return;
    const r = element.getBoundingClientRect();
    const at = placeNotice(
      deps.anchor(),
      deps.card(),
      r.width || 300,
      r.height || 40,
      window.innerWidth,
      window.innerHeight,
    );
    if (!at) {
      // No room clear of the card: it waits, undrawn, until the card is gone.
      element.style.visibility = "hidden";
      return;
    }
    element.style.left = `${Math.round(at.left)}px`;
    element.style.top = `${Math.round(at.top)}px`;
    element.dataset.rise = at.rise;
    element.style.visibility = "";
    if (waiting !== null) {
      const ms = waiting;
      waiting = null;
      timer = setTimer(hide, ms);
    }
  }

  function hide(): void {
    timer = null;
    waiting = null;
    element.hidden = true;
    element.textContent = "";
    live.textContent = "";
  }

  const say: Toast = (text, ms = NOTICE_MS, tone) => {
    if (timer !== null) clearTimer(timer);
    timer = null;
    waiting = ms;
    const line = text.slice(0, MAX_CHARS);
    element.textContent = line;
    element.classList.toggle("problem", tone === "problem");
    element.hidden = false;
    // Played again for a new notice, even one with the same words.
    element.style.animation = "none";
    void element.offsetWidth;
    element.style.animation = "";
    // Said at once; drawn (and timed) once it has a place clear of the card.
    live.textContent = "";
    live.textContent = line;
    place();
  };

  return { element, live, say, place };
}

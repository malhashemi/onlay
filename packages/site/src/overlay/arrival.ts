// The arrival card, rebuilt for the landing page after the extension's
// (packages/extension/src/overlay/arrival-card.ts): something new that needs
// the visitor rises from the launcher, once. It says who and what (the one
// arrival rule's headline, with the reason's icon), the message's first line
// and where, and offers Open and a dismiss. It stays 8 seconds with a thin line
// for the time left, waits while the pointer is over it or focus is inside it,
// never takes focus, is said once through a polite live region, and Escape
// inside it dismisses it. The Attention fragment draws the same card, at rest.
import { previewFirstLine } from "@onlay/protocol";
import { arrivalFallback, type Box, placeArrival, type Rise } from "@onlay/render/arrival-place";
import { avatar, el, type Person } from "./dom";
import { reasonIcon } from "./reason-icon";
import { ARRIVAL } from "./strings";

/** How long the card stays, unless the pointer or focus holds it. */
export const ARRIVAL_MS = 8000;

/** What one card shows. */
export interface ArrivalView {
  /** The headline, worded by `arrivalHeadline`. */
  title: string;
  /** Why it needs the visitor: the reason's icon. */
  because: string;
  /** The message as written: the card shows its first line. */
  body: string;
  /** Where it is (`on this page`). */
  where: string;
  /** Who wrote it: their face. */
  person?: Person;
}

/** The sentence a screen reader hears once (the extension's `arrivalSpoken`). */
export function arrivalSpoken(view: ArrivalView): string {
  const stop = (t: string) => (/[.!?…:]$/.test(t) ? t : `${t}.`);
  const parts = [`Onlay: ${stop(view.title)}`];
  const line = previewFirstLine(view.body).trim();
  if (line !== "") parts.push(stop(line));
  if (view.where !== "") parts.push(`${view.where}.`);
  return parts.join(" ");
}

/**
 * The card's content. Live, Open and the dismiss are buttons; at rest (the
 * fragment) they are their stand-ins, dressed the same.
 */
function fill(
  card: HTMLElement,
  view: ArrivalView,
  on: { open(): void; dismiss(): void } | null,
): HTMLElement {
  const row = el("div", "arrival-row");
  if (view.person) row.appendChild(avatar(view.person, "md"));
  const main = el("div", "arrival-main");
  const head = el("div", "arrival-head");
  const mark = reasonIcon(view.because);
  if (mark) head.appendChild(mark);
  head.appendChild(el("div", "arrival-title", view.title));
  main.appendChild(head);
  const line = previewFirstLine(view.body).trim();
  if (line !== "") main.appendChild(el("div", "arrival-line", line));
  if (view.where !== "") main.appendChild(el("div", "arrival-where", view.where));
  const x = el(on ? "button" : "span", "arrival-x", ARRIVAL.dismissGlyph);
  if (on) {
    (x as HTMLButtonElement).type = "button";
    x.setAttribute("aria-label", ARRIVAL.dismiss);
    x.addEventListener("click", () => on.dismiss());
  } else x.setAttribute("aria-hidden", "true");
  row.append(main, x);
  const actions = el("div", "arrival-actions");
  const open = el(on ? "button" : "span", "btn primary sm", ARRIVAL.open);
  if (on) {
    (open as HTMLButtonElement).type = "button";
    open.addEventListener("click", () => on.open());
  }
  actions.appendChild(open);
  const time = el("div", "arrival-time");
  const left = el("div", "arrival-time-left");
  time.appendChild(left);
  card.append(row, actions, time);
  return left;
}

/** The card at rest, risen from the bubble (`rise` from `placeArrival`): the Attention fragment's. */
export function arrivalAtRest(view: ArrivalView, rise: Rise): HTMLElement {
  const card = el("div", "arrival-card at-rest");
  card.setAttribute("role", "group");
  card.setAttribute("aria-label", "Onlay");
  card.dataset.rise = rise;
  fill(card, view, null);
  return card;
}

export interface ArrivalCardDeps {
  /** The launcher's box: the card rises from it. */
  anchor(): Box | null;
  /** The card went (a notice waiting for room may show now). */
  onGone?(): void;
  setTimer?(fn: () => void, ms: number): unknown;
  clearTimer?(handle: unknown): void;
  now?(): number;
}

export interface ArrivalCard {
  element: HTMLElement;
  /** The polite live region: mounted once, before any arrival. */
  live: HTMLElement;
  show(view: ArrivalView, open: () => void): void;
  dismiss(): void;
  isShown(): boolean;
  paused(): boolean;
  remaining(): number;
  /** Re-place it beside the launcher (a resize, a drag). */
  place(): void;
}

export function createArrivalCard(deps: ArrivalCardDeps): ArrivalCard {
  const setTimer = deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer =
    deps.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const now = deps.now ?? (() => Date.now());

  const card = el("div", "arrival-card");
  card.setAttribute("role", "group");
  card.setAttribute("aria-label", "Onlay");
  card.hidden = true;
  const live = el("div", "arrival-live");
  live.setAttribute("role", "status");
  live.setAttribute("aria-live", "polite");
  live.setAttribute("aria-atomic", "true");

  let up = false;
  let timer: unknown = null;
  let startedAt = 0;
  let left = ARRIVAL_MS;
  let hovered = false;
  let focusInside = false;
  let lineAnim: Animation | null = null;

  const running = (): boolean => timer !== null;
  function stopTimer(): void {
    if (timer !== null) clearTimer(timer);
    timer = null;
  }
  function pause(): void {
    if (!running()) return;
    left = Math.max(0, left - (now() - startedAt));
    stopTimer();
    lineAnim?.pause();
    card.classList.add("paused");
  }
  function resume(): void {
    if (!up || running() || hovered || focusInside) return;
    startedAt = now();
    timer = setTimer(() => dismiss(), left);
    lineAnim?.play();
    card.classList.remove("paused");
  }
  function dismiss(): void {
    const was = up;
    stopTimer();
    lineAnim?.cancel();
    lineAnim = null;
    up = false;
    hovered = false;
    focusInside = false;
    card.hidden = true;
    card.classList.remove("paused");
    card.replaceChildren();
    live.textContent = "";
    if (was) deps.onGone?.();
  }
  function place(): void {
    if (!up) return;
    const r = card.getBoundingClientRect();
    const w = r.width || 320;
    const h = r.height || 120;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const orb = deps.anchor();
    const at = orb ? placeArrival(orb, w, h, vw, vh) : arrivalFallback(w, h, vw, vh);
    card.style.left = `${Math.round(at.left)}px`;
    card.style.top = `${Math.round(at.top)}px`;
    card.dataset.rise = at.rise;
  }

  card.addEventListener("pointerenter", () => {
    hovered = true;
    pause();
  });
  card.addEventListener("pointerleave", () => {
    hovered = false;
    resume();
  });
  card.addEventListener("focusin", () => {
    focusInside = true;
    pause();
  });
  card.addEventListener("focusout", (e) => {
    const to = (e as FocusEvent).relatedTarget as Node | null;
    if (to && card.contains(to)) return;
    focusInside = false;
    resume();
  });
  card.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    e.stopPropagation();
    dismiss();
  });

  function show(view: ArrivalView, open: () => void): void {
    dismiss();
    up = true;
    const line = fill(card, view, {
      open: () => {
        dismiss();
        open();
      },
      dismiss,
    });
    card.hidden = false;
    place();
    // Said once, politely; the card itself never takes focus.
    live.textContent = arrivalSpoken(view);
    left = ARRIVAL_MS;
    // The time-left line stands still under reduced motion; the card still goes at its time.
    const calm =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    lineAnim =
      !calm && typeof line.animate === "function"
        ? line.animate([{ transform: "scaleX(1)" }, { transform: "scaleX(0)" }], {
            duration: ARRIVAL_MS,
            easing: "linear",
            fill: "forwards",
          })
        : null;
    resume();
  }

  return {
    element: card,
    live,
    show,
    dismiss,
    isShown: () => up,
    paused: () => up && !running(),
    remaining: () => (running() ? Math.max(0, left - (now() - startedAt)) : left),
    place,
  };
}

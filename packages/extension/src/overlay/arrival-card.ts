// The arrival card: something new that needs the person rises from the orb,
// once, on the tab they are looking at (the service worker decides which tab,
// and that it is new). It says who and what, the message's first line and
// where, and offers Open and a dismiss; several at once show as the newest and
// "and N more". It stays 8 seconds, with a thin line for the time left, and
// waits while the pointer is over it or focus is inside it. It never takes
// focus, is announced politely once, and Escape inside it dismisses it. Every
// action needs a trusted event; it is not draggable. Text from other people
// and from pages only ever goes into text nodes.
import { arrivalMore, previewFirstLine } from "@onlay/protocol";
import { avatar, el } from "./dom";
import type { PersonView } from "./people";
import { reasonIcon } from "./reason-icon";
import { onRouted } from "./typing-router";

/** One arrival, as the service worker hands it over. */
export interface ArrivalItem {
  spaceId: string;
  interactionId: string;
  kind: string;
  /** The headline, worded by the one arrival rule (the space's `notify` title). */
  title: string;
  /** The message (or Edit intent) as written; the card shows its first line. */
  body: string;
  url?: string;
  hostUrl?: string;
  fromActorId?: string;
  because?: string;
  msgId?: string;
  agent?: boolean;
}

/** What the card shows: the newest arrival and how many more came with it. */
export interface ArrivalBatch {
  newest: ArrivalItem;
  more: number;
}

/** How long the card stays, unless the pointer or focus holds it. */
export const ARRIVAL_MS = 8000;
/** Room kept between the card, the orb and the viewport's edges. */
const GAP = 10;
const EDGE = 8;

const ARRIVAL_COPY = {
  open: "Open",
  dismiss: "Dismiss",
  dismissGlyph: "×",
} as const;

export interface ArrivalCardDeps {
  /** The writer, looked up in the arrival's own space. */
  person(id: string, spaceId: string): PersonView;
  /** Where it is, shown (`on this page`, a page, a space), and spoken. */
  where(item: ArrivalItem): { shown: string; spoken: string };
  /** The orb's box: the card rises from it. */
  anchor(): DOMRect | null;
  /** Open the thread as the overlay opens threads from the Inbox. */
  open(item: ArrivalItem): void;
  /** Open the Inbox (the command bar's Inbox mode). */
  openInbox(): void;
  /** Timers (tests drive them). */
  setTimer?(fn: () => void, ms: number): unknown;
  clearTimer?(handle: unknown): void;
  now?(): number;
}

export interface ArrivalCard {
  element: HTMLElement;
  /** The polite live region: mounted once, before any arrival. */
  live: HTMLElement;
  /** Show a batch; true once it is on screen. */
  show(batch: ArrivalBatch): boolean;
  dismiss(): void;
  isShown(): boolean;
  /** The card is waiting (pointer over it or focus inside), with this long left. */
  paused(): boolean;
  remaining(): number;
  /** Re-place it beside the orb (the window changed size). */
  place(): void;
}

/** A page as the card names it: host and path, no scheme, query or fragment. */
function pageLabel(url: string | undefined): string {
  if (url === undefined) return "";
  try {
    const u = new URL(url);
    const path = u.pathname === "/" ? "" : u.pathname;
    return `${u.host}${path}`;
  } catch {
    return "";
  }
}

/**
 * Where an arrival is (the copywriter's rules): `on this page`, the page, or
 * `Inbox` for one bound to no page; with several spaces, the space first.
 * Spoken with a comma where it is shown with a middle dot.
 */
export function arrivalWhere(
  item: Pick<ArrivalItem, "url" | "hostUrl">,
  at: { onThisPage: boolean; multiSpace: boolean; spaceName: string },
): { shown: string; spoken: string } {
  const page =
    item.url === undefined
      ? null
      : at.onThisPage
        ? "on this page"
        : pageLabel(item.hostUrl ?? item.url);
  if (!at.multiSpace) {
    const one = page ?? "Inbox";
    return { shown: one, spoken: one };
  }
  if (page === null || page === "") return { shown: at.spaceName, spoken: at.spaceName };
  return { shown: `${at.spaceName} · ${page}`, spoken: `${at.spaceName}, ${page}` };
}

const str = (v: unknown, max: number): string | undefined =>
  typeof v === "string" ? v.slice(0, max) : undefined;

/** The arrivals a service worker message carries, each checked; anything malformed is left out. */
export function parseArrivalItems(raw: unknown): ArrivalItem[] {
  if (!Array.isArray(raw)) return [];
  const out: ArrivalItem[] = [];
  for (const r of raw.slice(0, 50)) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const spaceId = str(o.spaceId, 64);
    const interactionId = str(o.interactionId, 64);
    const kind = str(o.kind, 16);
    const title = str(o.title, 200);
    if (!spaceId || !interactionId || !kind || title === undefined) continue;
    const url = str(o.url, 2048);
    const hostUrl = str(o.hostUrl, 2048);
    const fromActorId = str(o.fromActorId, 128);
    const because = str(o.because, 64);
    const msgId = str(o.msgId, 128);
    out.push({
      spaceId,
      interactionId,
      kind,
      title,
      body: str(o.body, 2000) ?? "",
      ...(url !== undefined ? { url } : {}),
      ...(hostUrl !== undefined ? { hostUrl } : {}),
      ...(fromActorId !== undefined ? { fromActorId } : {}),
      ...(because !== undefined ? { because } : {}),
      ...(msgId !== undefined ? { msgId } : {}),
      ...(o.agent === true ? { agent: true } : {}),
    });
  }
  return out;
}

/** The sentence a screen reader hears once (the copywriter's pattern). */
export function arrivalSpoken(
  headline: string,
  firstLine: string,
  whereSpoken: string,
  more: number,
): string {
  // A sentence that already ends in a stop keeps its own.
  const stop = (t: string) => (/[.!?…:]$/.test(t) ? t : `${t}.`);
  const parts = [`Onlay: ${stop(headline)}`];
  if (firstLine.trim() !== "") parts.push(stop(firstLine.trim()));
  if (whereSpoken !== "") parts.push(`${whereSpoken}.`);
  if (more > 0)
    parts.push(more === 1 ? "And 1 more thread in Inbox." : `And ${more} more threads in Inbox.`);
  return parts.join(" ");
}

/** Which way something rises out of the orb: up from one below it, down from one above it, or out sideways. */
export type Rise = "up" | "down" | "left" | "right";

/**
 * Where the card goes, beside an orb at `orb` in a `vw`×`vh` viewport, for a
 * card `w`×`h`: above the orb when it fits, else below, else to its side;
 * aligned with the orb's nearer edge; always on screen. `rise` is the way it
 * moves into place, out of the orb: up when above it, down when below it.
 */
export function placeArrival(
  orb: { left: number; top: number; right: number; bottom: number },
  w: number,
  h: number,
  vw: number,
  vh: number,
): { left: number; top: number; rise: Rise } {
  const clampX = (x: number) => Math.min(Math.max(x, EDGE), Math.max(EDGE, vw - w - EDGE));
  const clampY = (y: number) => Math.min(Math.max(y, EDGE), Math.max(EDGE, vh - h - EDGE));
  const rightHalf = (orb.left + orb.right) / 2 > vw / 2;
  const alignedX = clampX(rightHalf ? orb.right - w : orb.left);
  if (orb.top - GAP - h >= EDGE) return { left: alignedX, top: orb.top - GAP - h, rise: "up" };
  if (orb.bottom + GAP + h <= vh - EDGE)
    return { left: alignedX, top: orb.bottom + GAP, rise: "down" };
  const side = rightHalf ? orb.left - GAP - w : orb.right + GAP;
  return {
    left: clampX(side),
    top: clampY((orb.top + orb.bottom) / 2 - h / 2),
    rise: rightHalf ? "left" : "right",
  };
}

/** With no orb on screen: the corner the orb sits in by default, rising up. */
export function arrivalFallback(
  w: number,
  h: number,
  vw: number,
  vh: number,
): { left: number; top: number; rise: Rise } {
  return { left: Math.max(EDGE, vw - w - 18), top: Math.max(EDGE, vh - h - 74), rise: "up" };
}

export function createArrivalCard(deps: ArrivalCardDeps): ArrivalCard {
  const setTimer = deps.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const clearTimer =
    deps.clearTimer ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
  const now = deps.now ?? (() => Date.now());

  const card = el("div", "arrival-card");
  card.setAttribute("role", "group");
  card.setAttribute("aria-label", "Onlay");
  card.style.display = "none";
  // A polite live region that exists before anything is said in it.
  const live = el("div", "arrival-live");
  live.setAttribute("role", "status");
  live.setAttribute("aria-live", "polite");
  live.setAttribute("aria-atomic", "true");

  let current: ArrivalBatch | null = null;
  let timer: unknown = null;
  let startedAt = 0;
  let left = ARRIVAL_MS;
  let hovered = false;
  let focusInside = false;
  let line: HTMLElement | null = null;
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
    if (!current || running() || hovered || focusInside) return;
    startedAt = now();
    timer = setTimer(() => dismiss(), left);
    lineAnim?.play();
    card.classList.remove("paused");
  }

  function dismiss(): void {
    stopTimer();
    lineAnim?.cancel();
    lineAnim = null;
    current = null;
    hovered = false;
    focusInside = false;
    card.style.display = "none";
    card.classList.remove("paused");
    while (card.firstChild) card.removeChild(card.firstChild);
    live.textContent = "";
  }

  function place(): void {
    if (!current) return;
    const orb = deps.anchor();
    const r = card.getBoundingClientRect();
    const w = r.width || 320;
    const h = r.height || 120;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const at = orb ? placeArrival(orb, w, h, vw, vh) : arrivalFallback(w, h, vw, vh);
    card.style.left = `${Math.round(at.left)}px`;
    card.style.top = `${Math.round(at.top)}px`;
    // Rise from the orb: the card's start sits on the orb's side of it.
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
  onRouted<KeyboardEvent>(card, "keydown", (e) => {
    if (e.key !== "Escape" || !e.isTrusted) return;
    e.stopPropagation();
    dismiss();
  });

  function show(batch: ArrivalBatch): boolean {
    dismiss();
    const item = batch.newest;
    current = batch;
    const writer = deps.person(item.fromActorId ?? "", item.spaceId);
    const firstLine = previewFirstLine(item.body).trim();
    const where = deps.where(item);

    const row = el("div", "arrival-row");
    if (item.fromActorId) row.appendChild(avatar(writer, "md"));
    const main = el("div", "arrival-main");
    // The sentence headline, with the reason's icon beside it.
    const head = el("div", "arrival-head");
    const mark = reasonIcon(item.because);
    if (mark) head.appendChild(mark);
    head.appendChild(el("div", "arrival-title", item.title));
    main.appendChild(head);
    if (firstLine !== "") main.appendChild(el("div", "arrival-line", firstLine));
    if (where.shown !== "") main.appendChild(el("div", "arrival-where", where.shown));
    const x = el("button", "arrival-x", ARRIVAL_COPY.dismissGlyph) as HTMLButtonElement;
    x.type = "button";
    x.setAttribute("aria-label", ARRIVAL_COPY.dismiss);
    x.addEventListener("click", (e) => {
      if (!e.isTrusted) return;
      dismiss();
    });
    row.append(main, x);

    const actions = el("div", "arrival-actions");
    const open = el("button", "btn primary sm", ARRIVAL_COPY.open) as HTMLButtonElement;
    open.type = "button";
    open.addEventListener("click", (e) => {
      if (!e.isTrusted) return;
      dismiss();
      deps.open(item);
    });
    actions.appendChild(open);
    if (batch.more > 0) {
      const more = el("button", "arrival-more", arrivalMore(batch.more)) as HTMLButtonElement;
      more.type = "button";
      more.addEventListener("click", (e) => {
        if (!e.isTrusted) return;
        dismiss();
        deps.openInbox();
      });
      actions.appendChild(more);
    }

    const time = el("div", "arrival-time");
    line = el("div", "arrival-time-left");
    time.appendChild(line);
    card.append(row, actions, time);

    card.style.display = "flex";
    place();
    // Said once, politely; the card itself never takes focus.
    live.textContent = arrivalSpoken(item.title, firstLine, where.spoken, batch.more);
    left = ARRIVAL_MS;
    lineAnim =
      typeof line.animate === "function"
        ? line.animate([{ transform: "scaleX(1)" }, { transform: "scaleX(0)" }], {
            duration: ARRIVAL_MS,
            easing: "linear",
            fill: "forwards",
          })
        : null;
    resume();
    return true;
  }

  return {
    element: card,
    live,
    show,
    dismiss,
    isShown: () => current !== null,
    paused: () => current !== null && !running(),
    remaining: () => (running() ? Math.max(0, left - (now() - startedAt)) : left),
    place,
  };
}

// Arrivals (a space's `notify` frame: a new message in a thread the person
// follows or is mentioned in, an Edit ready to verify, …): the service worker
// decides, once per arrival, how the person hears of it. Only the tab they are
// looking at (the active tab of the focused window, its top frame) gets the
// card, and only when its content script says it showed it; otherwise, with
// no focused window or a tab that can't show it, a system notification.
// Never both. Arrivals that land together become one card or notification.
// Pure over injected ports: sw.ts binds chrome, tests drive it by hand.
import { ARRIVAL_BODY_MAX, arrivalFallbackBody, previewFirstLine } from "@onlay/protocol";

/** One arrival as the content script's card and the system notification need it. */
export interface Arrival {
  spaceId: string;
  interactionId: string;
  kind: string;
  title: string;
  body: string;
  url?: string;
  hostUrl?: string;
  stakes?: "routine" | "careful" | "dangerous";
  because?: string;
  msgId?: string;
  fromActorId?: string;
  agent?: boolean;
  /** What caused it, stable across repeats (the space's `eventId`). */
  eventId?: string;
  /** The space's access revision when it came: a change since drops it. */
  rev: number;
}

/**
 * The key "announced once" is kept under: the thread and what caused it (the
 * space's `eventId`; an older server's message id), whatever repeats it.
 */
function arrivalKey(a: Arrival): string | null {
  const event = a.eventId ?? a.msgId;
  return event !== undefined ? `${a.spaceId}/${a.interactionId}/${event}` : null;
}

/** What the looked-at tab said: it showed the card, or it had the thread open (seen). */
export type TabAnswer = { handled: boolean };

/**
 * What the looked-at tab is handed: the newest arrival of each thread (at most
 * `CARD_THREADS`, the newest threads), how many threads arrived in all, and
 * the account generation they belong to (the tab refuses another's).
 */
export interface CardPayload {
  items: Arrival[];
  threads: number;
  generation: number;
  /** Each space's access revision the items were checked against. */
  revs: Record<string, number>;
}

/** The most threads a card message carries (it shows one and counts the rest). */
export const CARD_THREADS = 50;

/**
 * Every port that hands something on is given the generation the arrivals
 * belong to, and must check it against the signed-in account's right before
 * it acts: nothing of one account ever reaches a page or the system tray once
 * the account moved on.
 */
export interface AnnouncerPorts {
  /** Keys already announced under this account generation (this browser session). */
  announced(generation: number): Promise<string[]>;
  remember(keys: string[], generation: number): Promise<void>;
  /** The tab the person is looking at, when a browser window has focus and the tab can show it. */
  lookedAt(): Promise<{ tabId: number } | null>;
  /** Ask the tab's top frame to show the card; null when it doesn't answer in time or wasn't asked. */
  askTab(tabId: number, payload: CardPayload): Promise<TabAnswer | null>;
  /** One system notification for the arrivals (normal priority); true once it was shown. */
  notify(items: Arrival[], generation: number): Promise<boolean>;
  /** The signed-in account's generation now: an arrival from another one is dropped. */
  generation(): number;
  /** Each space's access revision now: an arrival from before a change is dropped. */
  revs(): Promise<Record<string, number>>;
  setTimer(fn: () => void, ms: number): unknown;
}

/** Where the announced keys live (`chrome.storage.session`, this browser session). */
export const ANNOUNCED_KEY = "announced";

/** Arrivals within this long of each other are announced together. */
export const GATHER_MS = 300;
/** How many announced keys are kept (the newest). */
const KEEP = 400;

export interface Announcer {
  /** An arrival from a space's socket, under the account generation it came in on. */
  push(a: Arrival, generation: number): void;
  /** Settles once everything pushed so far was announced (tests). */
  idle(): Promise<void>;
}

/**
 * The arrival that stands for each thread, newest threads last (what a card
 * and a notification need): the thread's newest ordinary arrival, or its
 * newest reaction when nothing else came for it. A reaction never hides a
 * new message of its thread.
 */
export function newestPerThread(items: readonly Arrival[]): Arrival[] {
  const byThread = new Map<string, Arrival>();
  for (const a of items) {
    const key = `${a.spaceId}/${a.interactionId}`;
    const had = byThread.get(key);
    if (had && had.because !== "reaction" && a.because === "reaction") continue;
    byThread.delete(key);
    byThread.set(key, a);
  }
  return [...byThread.values()];
}

export function createAnnouncer(ports: AnnouncerPorts): Announcer {
  let pending: Array<{ a: Arrival; generation: number }> = [];
  let scheduled = false;
  let chain: Promise<void> = Promise.resolve();

  async function flush(gathered: Array<{ a: Arrival; generation: number }>): Promise<void> {
    const generation = ports.generation();
    const current = () => ports.generation() === generation;
    const batch = gathered.filter((g) => g.generation === generation).map((g) => g.a);
    if (batch.length === 0) return;
    // Once per arrival: a key already announced is dropped, and so is a repeat in the batch.
    const known = new Set(await ports.announced(generation));
    const fresh: Arrival[] = [];
    const keys: string[] = [];
    for (const a of batch) {
      const key = arrivalKey(a);
      if (key !== null && (known.has(key) || keys.includes(key))) continue;
      if (key !== null) keys.push(key);
      fresh.push(a);
    }
    if (fresh.length === 0 || !current()) return;
    /** The arrivals whose space's access is as it was when they came. */
    const sameAccess = async (
      items: Arrival[],
    ): Promise<{ items: Arrival[]; revs: Record<string, number> }> => {
      const now = await ports.revs();
      const kept = items.filter((a) => (now[a.spaceId] ?? 0) === a.rev);
      return {
        items: kept,
        revs: Object.fromEntries(kept.map((a) => [a.spaceId, now[a.spaceId] ?? 0])),
      };
    };
    const tab = await ports.lookedAt();
    if (!current()) return;
    let shown = false;
    let delivered: Arrival[] = [];
    if (tab) {
      const checked = await sameAccess(fresh);
      if (!current() || checked.items.length === 0) return;
      const threads = newestPerThread(checked.items);
      const answer = await ports.askTab(tab.tabId, {
        items: threads.slice(-CARD_THREADS),
        threads: threads.length,
        generation,
        revs: checked.revs,
      });
      shown = answer?.handled === true;
      if (shown) delivered = checked.items;
    }
    if (!current()) return;
    if (!shown) {
      const checked = await sameAccess(fresh);
      if (!current() || checked.items.length === 0) return;
      shown = await ports.notify(checked.items, generation);
      if (shown) delivered = checked.items;
    }
    // Recorded as announced only once it was: a card shown, or a notification.
    const done = delivered.map(arrivalKey).filter((k): k is string => k !== null);
    if (shown && done.length > 0 && current())
      await ports.remember([...known, ...done].slice(-KEEP), generation);
  }

  return {
    push(a, generation) {
      pending.push({ a, generation });
      if (scheduled) return;
      scheduled = true;
      ports.setTimer(() => {
        scheduled = false;
        const batch = pending;
        pending = [];
        chain = chain.then(() => flush(batch)).catch(() => {});
      }, GATHER_MS);
    },
    idle: () => chain,
  };
}

/** How many threads a batch is about (one card or notification per batch). */
export function threadCount(items: readonly Arrival[]): number {
  return new Set(items.map((a) => `${a.spaceId}/${a.interactionId}`)).size;
}

/** Where a system notification's click goes. */
export type NotificationTarget =
  | { inbox: true }
  | { spaceId: string; interactionId: string; url?: string };

/**
 * One system notification for arrivals that came together (the copywriter's
 * patterns). One thread opens that thread; several open the Inbox, since one
 * click can't open them all.
 */
export function notificationFor(
  items: readonly Arrival[],
  where: { multiSpace: boolean; spaceName(spaceId: string): string },
): {
  id: string;
  title: string;
  message: string;
  contextMessage: string;
  stakes?: "routine" | "careful" | "dangerous";
  target: NotificationTarget;
} | null {
  const newest = newestPerThread(items).at(-1);
  if (!newest) return null;
  const n = threadCount(items);
  const firstLine = previewFirstLine(newest.body).trim();
  const page = pageOf(newest.hostUrl ?? newest.url);
  const space = where.spaceName(newest.spaceId);
  const contextMessage =
    n > 1 ? "" : where.multiSpace ? (page !== "" ? `${space} · ${page}` : space) : page;
  const stakes = items.some((a) => a.stakes === "dangerous")
    ? "dangerous"
    : items.some((a) => a.stakes === "careful")
      ? "careful"
      : newest.stakes;
  return {
    id: n > 1 ? GROUPED_NOTIFICATION_ID : newest.interactionId,
    title: n > 1 ? `${n} items need you in Onlay` : newest.title,
    message:
      n > 1
        ? "Open your Inbox to see what's new."
        : (firstLine === "" ? arrivalFallbackBody(newest.because) : firstLine).slice(
            0,
            ARRIVAL_BODY_MAX,
          ),
    contextMessage,
    ...(stakes !== undefined ? { stakes } : {}),
    target:
      n > 1
        ? { inbox: true }
        : {
            spaceId: newest.spaceId,
            interactionId: newest.interactionId,
            ...(newest.url !== undefined ? { url: newest.url } : {}),
          },
  };
}

/** The id of the one notification that stands for several threads. */
export const GROUPED_NOTIFICATION_ID = "onlay-arrivals";

/** A page as a notification names it: host and path. */
function pageOf(url: string | undefined): string {
  if (url === undefined) return "";
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname === "/" ? "" : u.pathname}`;
  } catch {
    return "";
  }
}

/** What the system notification's hand-off needs (sw.ts binds chrome). */
export interface NotifyPorts {
  /** The signed-in account's generation now. */
  generation(): number;
  /** Each space's access revision now. */
  revs(): Promise<Record<string, number>>;
  /** Keep where the notification's click goes. */
  storeTarget(key: string, value: Record<string, unknown>): Promise<void>;
  dropTarget(key: string): Promise<void>;
  /** Show it; throws when the system refuses. */
  create(id: string, n: NonNullable<ReturnType<typeof notificationFor>>): Promise<void>;
}

/**
 * One system notification for the arrivals still of this account and of a
 * space whose access is as it was; true once shown. The account and every
 * space's revision are compared again after its click target is written,
 * right before it is shown; refused there, or by the system, it leaves no
 * target behind.
 */
export async function dispatchNotification(
  items: readonly Arrival[],
  generation: number,
  where: { multiSpace: boolean; spaceName(spaceId: string): string },
  ports: NotifyPorts,
): Promise<boolean> {
  if (ports.generation() !== generation) return false;
  const before = await ports.revs();
  const kept = items.filter((a) => (before[a.spaceId] ?? 0) === a.rev);
  const n = notificationFor(kept, where);
  if (!n || ports.generation() !== generation) return false;
  await ports.storeTarget(n.id, { ...n.target, generation });
  const now = await ports.revs();
  if (ports.generation() !== generation || kept.some((a) => (now[a.spaceId] ?? 0) !== a.rev)) {
    await ports.dropTarget(n.id);
    return false;
  }
  try {
    await ports.create(n.id, n);
    return true;
  } catch {
    await ports.dropTarget(n.id);
    return false;
  }
}

/**
 * Each space's access revision, raised by either revocation signal (an
 * `access-changed` frame, or the space's socket closed for revoked access):
 * whatever was queued for that space no longer matches it. Raises are
 * serialised, so two at once never lose one.
 */
export function createAccessRevs(store: {
  get(): Promise<Record<string, number>>;
  set(revs: Record<string, number>): Promise<void>;
}): { all(): Promise<Record<string, number>>; bump(spaceId: string): Promise<number> } {
  let chain: Promise<unknown> = Promise.resolve();
  return {
    // After any raise already on its way: a check never reads the revision a
    // revocation is about to replace.
    all: () => chain.then(() => store.get()),
    bump(spaceId) {
      const next = chain.then(async () => {
        const revs = await store.get();
        const rev = (revs[spaceId] ?? 0) + 1;
        await store.set({ ...revs, [spaceId]: rev });
        return rev;
      });
      chain = next.catch(() => {});
      return next;
    },
  };
}

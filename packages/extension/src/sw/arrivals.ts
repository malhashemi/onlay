// Arrivals (a space's `notify` frame: a new message in a thread the person
// follows or is mentioned in, an Edit ready to verify, …): the service worker
// decides, once per arrival, how the person hears of it. Only the tab they are
// looking at (the active tab of the focused window, its top frame) gets the
// card, and only when its content script says it showed it; otherwise, with
// no focused window or a tab that can't show it, a system notification.
// Never both. Arrivals that land together become one card or notification.
// Pure over injected ports: sw.ts binds chrome, tests drive it by hand.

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
}

/** The key "announced once" is kept under: a message is one arrival, whatever repeats it. */
function arrivalKey(a: Arrival): string | null {
  return a.msgId !== undefined ? `${a.spaceId}/${a.interactionId}/${a.msgId}` : null;
}

/** What the looked-at tab said: it showed the card, or it had the thread open (seen). */
export type TabAnswer = { handled: boolean };

export interface AnnouncerPorts {
  /** Keys already announced (this account, this browser session). */
  announced(): Promise<string[]>;
  remember(keys: string[]): Promise<void>;
  /** The tab the person is looking at, when a browser window has focus and the tab can show it. */
  lookedAt(): Promise<{ tabId: number } | null>;
  /** Ask the tab's top frame to show the batch; null when it doesn't answer in time. */
  askTab(tabId: number, items: Arrival[]): Promise<TabAnswer | null>;
  /** A system notification for the batch (normal priority). */
  notify(items: Arrival[]): Promise<void>;
  /** The signed-in account's generation now: an arrival from another one is dropped. */
  generation(): number;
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
    const seen = new Set(await ports.announced());
    const fresh: Arrival[] = [];
    for (const a of batch) {
      const key = arrivalKey(a);
      if (key !== null && seen.has(key)) continue;
      if (key !== null) seen.add(key);
      fresh.push(a);
    }
    if (fresh.length === 0) return;
    const keys = fresh.map(arrivalKey).filter((k): k is string => k !== null);
    if (keys.length > 0) await ports.remember([...seen].slice(-KEEP));
    if (!current()) return;
    const tab = await ports.lookedAt();
    if (tab) {
      const answer = await ports.askTab(tab.tabId, fresh);
      if (answer?.handled === true) return;
    }
    if (!current()) return;
    await ports.notify(fresh);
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

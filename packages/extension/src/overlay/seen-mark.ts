// Seeing what is open: a new message in a thread the person has open, on a
// visible tab, is marked seen (their own act; the space tells no one else).
// Only what the open surface shows counts, and the mark moves on only once the
// space took it: a write that failed is tried again at the next showing.

/** A message id's number (`m12` → 12); 0 for one that has none. */
export function msgNum(msgId: string | undefined): number {
  const n = Number.parseInt((msgId ?? "").slice(1), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** The newest message number a shown thread holds (system notes aside). */
export function newestShown(
  thread: ReadonlyArray<{ msgId: string; system?: boolean | undefined }>,
): number {
  let n = 0;
  for (const m of thread) if (!m.system) n = Math.max(n, msgNum(m.msgId));
  return n;
}

export interface SeenTracker {
  /** The person just opened the thread: what it shows is marked afresh. */
  opened(id: string): void;
  /** The thread shows on a visible tab up to message number `shown`. */
  showing(t: { id: string; spaceId: string; shown: number }): void;
  /** Another account's: forget everything. */
  forget(): void;
}

export function createSeenTracker(deps: {
  /** Ask the space to mark it seen up to `upTo`; true once it did. */
  send(spaceId: string, id: string, upTo: string): Promise<boolean>;
}): SeenTracker {
  /** What the space has taken, per thread. */
  const acked = new Map<string, number>();
  /** A mark on its way, per thread. */
  const sending = new Map<string, number>();
  let epoch = 0;
  return {
    opened(id) {
      acked.delete(id);
      sending.delete(id);
    },
    showing({ id, spaceId, shown }) {
      // The open's own read counts it seen too, but that read may have failed:
      // the first showing sends its mark all the same (one the space already
      // has changes nothing there).
      const was = acked.get(id) ?? 0;
      if (shown <= was || shown <= (sending.get(id) ?? 0)) return;
      sending.set(id, shown);
      const at = epoch;
      void deps.send(spaceId, id, `m${shown}`).then(
        (ok) => {
          if (at !== epoch || sending.get(id) !== shown) return;
          sending.delete(id);
          if (ok) acked.set(id, Math.max(acked.get(id) ?? 0, shown));
        },
        () => {
          if (at === epoch && sending.get(id) === shown) sending.delete(id);
        },
      );
    },
    forget() {
      epoch += 1;
      acked.clear();
      sending.clear();
    },
  };
}

/**
 * Which arrivals the looked-at tab announces, and which it marks seen instead:
 * one whose thread is open and already shows that very message is seen; any
 * other (not open, still loading, showing an older copy) is announced.
 */
export function splitArrivals<T extends { interactionId: string; msgId?: string }>(
  items: readonly T[],
  shownThread: (interactionId: string) => ReadonlyArray<{ msgId: string }> | null,
): { announce: T[]; seen: T[] } {
  const announce: T[] = [];
  const seen: T[] = [];
  for (const item of items) {
    const thread = shownThread(item.interactionId);
    const shows =
      thread !== null && item.msgId !== undefined && thread.some((m) => m.msgId === item.msgId);
    (shows ? seen : announce).push(item);
  }
  return { announce, seen };
}

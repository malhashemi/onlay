// The looked-at tab's side of an arrival (sw/arrivals.ts): the service worker
// hands it the card's arrivals with the account generation, each space's
// access revision and a deadline. The tab shows nothing of another account or
// of a space whose access changed since, paints nothing after the deadline
// (the service worker's system notification comes then instead), marks seen
// only a message its open thread already shows (and announces it after all if
// that mark fails), and says "handled" only when a card is really on screen,
// or every arrival was seen and none was left out of the message.
import { type ArrivalBatch, type ArrivalItem, parseArrivalItems } from "./arrival-card";
import { splitArrivals } from "./seen-mark";

export interface ArrivalReceiverDeps {
  /** A mounted overlay in a visible top frame, signed in. */
  ready(): boolean;
  /** The account generation this page knows now. */
  generation(): number | null;
  /** This page's newest access revision for a space (0 when never told), or null for a space it doesn't know. */
  accessRev(spaceId: string): number | null;
  /** The thread as an open, visible surface shows it now, or null. */
  shownThread(interactionId: string): ReadonlyArray<{ msgId: string }> | null;
  /** Mark it seen through this (shown) message; true once the space took it. */
  markSeen(item: ArrivalItem): Promise<boolean>;
  /** Put the card up; true when it is on screen. */
  show(batch: ArrivalBatch): boolean;
  now(): number;
}

export async function receiveArrival(
  msg: Record<string, unknown>,
  deps: ArrivalReceiverDeps,
): Promise<{ handled: boolean }> {
  const no = { handled: false };
  const generation = msg.generation;
  const deadline = msg.deadline;
  if (typeof generation !== "number" || typeof deadline !== "number") return no;
  const still = (): boolean =>
    deps.ready() && deps.generation() === generation && deps.now() < deadline;
  if (!still()) return no;
  const revs = (msg.revs ?? {}) as Record<string, unknown>;
  /** Of a space whose access is as it was when the arrival came. */
  const sameAccess = (i: ArrivalItem): boolean => {
    const rev = deps.accessRev(i.spaceId);
    return rev !== null && revs[i.spaceId] === rev;
  };
  const sent = parseArrivalItems(msg.items);
  const items = sent.filter(sameAccess);
  if (items.length === 0) return no;
  const split = splitArrivals(items, deps.shownThread);
  // A reaction the open thread shows is seen as it appears there: nothing to mark.
  const seenOk = await Promise.all(
    split.seen.map((i) => (i.because === "reaction" ? true : deps.markSeen(i))),
  );
  // A mark that failed: the person is told after all. In arrival order, so
  // the card's newest stays the newest.
  const failed = new Set(split.seen.filter((_, n) => !seenOk[n]));
  const wanted = items.filter((i) => split.announce.includes(i) || failed.has(i));
  const threads = typeof msg.threads === "number" ? msg.threads : 0;
  // Every arrival seen: handled, unless more threads arrived than this message
  // carried. Those were shown to no one, so the system notification tells them.
  if (wanted.length === 0)
    return { handled: threads <= new Set(sent.map((i) => i.interactionId)).size };
  // Access is checked again: it may have changed while the marks were written.
  const announce = wanted.filter(sameAccess);
  if (announce.length === 0 || !still()) return no;
  const seenThreads = new Set(split.seen.filter((_, n) => seenOk[n]).map((i) => i.interactionId))
    .size;
  const announced = new Set(announce.map((i) => i.interactionId)).size;
  const newest = announce.at(-1);
  if (!newest) return no;
  // Reactions alone ask nothing of the person, unless more came than this carried.
  const quiet =
    announce.every((i) => i.because === "reaction") &&
    threads <= new Set(sent.map((i) => i.interactionId)).size;
  return {
    handled: deps.show({
      newest,
      more: Math.max(announced, threads - seenThreads) - 1,
      ...(quiet ? { quiet: true as const } : {}),
    }),
  };
}

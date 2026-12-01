/**
 * How an arrival says who and what (the extension's arrival card and system
 * notification, the server's web push and `notify` titles): one rule, so
 * every place words the same arrival the same way. Plain strings: callers put
 * them in text nodes or notification fields, never markup.
 */

export interface ArrivalWords {
  /** The reader's reason (an attention `because`); unknown ones read as a reply. */
  because: string | undefined;
  /** Who did it: the message's writer, or the Edit's author for verify and waiting-on. */
  name: string;
  /** The thread's kind ("comment", "change", "ask"). */
  kind: string;
  /** The thing is the reader's own (their Edit to verify, their agent's answer). */
  own?: boolean;
}

/** The headline: `{name} replied`, `{name} mentioned you`, `Your agent answered`, … */
export function arrivalHeadline(w: ArrivalWords): string {
  switch (w.because) {
    case "mentioned":
      return `${w.name} mentioned you`;
    case "shared":
      return `${w.name} shared a thread with you`;
    case "agent-answered":
      return w.own ? "Your agent answered" : `${w.name} replied`;
    case "verify":
      return w.own ? "Your Edit is ready to verify" : `Edit from ${w.name} ready to verify`;
    case "waiting-on":
      return w.kind === "change"
        ? `Edit from ${w.name} waiting on you`
        : `${w.name} is waiting on you`;
    default:
      return `${w.name} replied`;
  }
}

/** A notification body when the arrival carries no text of its own. */
export function arrivalFallbackBody(because: string | undefined): string {
  if (because === "verify") return "Open in Onlay to check the real render.";
  if (because === "shared") return "Open in Onlay to read the thread.";
  return "Open in Onlay.";
}

/** "and 1 more thread in Inbox" / "and {n} more threads in Inbox". */
export function arrivalMore(n: number): string {
  return n === 1 ? "and 1 more thread in Inbox" : `and ${n} more threads in Inbox`;
}

/** The longest notification body (web push and the system notification). */
export const ARRIVAL_BODY_MAX = 120;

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
  /** A reaction's emoji. */
  emoji?: string;
  /** The person's agent did it (an agent's reaction). */
  agent?: boolean;
}

/**
 * The name a notice gives a person its reader's directory does not show: the
 * stand-in every client draws for someone it doesn't know.
 */
export const ARRIVAL_STAND_IN = "Someone";

/** What a reaction's headline keeps whole when it is cut: the name gives way first. */
const REACTED = " reacted with ";
/** The same for another person's agent: the name gives way right before `'s`. */
const AGENT_REACTED = "'s agent reacted with ";

/**
 * The headline: `{name} replied`, `{name} mentioned you`, `Your agent
 * answered`, … A reaction (`reaction`, a notice with no Inbox entry) reads the
 * same whether the person or their agent wrote the message.
 */
export function arrivalHeadline(w: ArrivalWords): string {
  switch (w.because) {
    case "reaction":
      if (w.agent)
        return w.own
          ? `Your agent${REACTED}${w.emoji ?? ""}`
          : `${w.name}${AGENT_REACTED}${w.emoji ?? ""}`;
      return `${w.name}${REACTED}${w.emoji ?? ""}`;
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
  if (because === "reaction") return "Open the thread in Onlay.";
  if (because === "shared") return "Open in Onlay to read the thread.";
  return "Open in Onlay.";
}

/**
 * A headline as two pieces for a place that cuts it to fit: `lead` may be cut
 * with an ellipsis, `keep` never is. A reaction's name gives way so
 * ` reacted with {emoji}` stays whole; any other headline is one piece.
 */
export function headlineParts(
  title: string,
  because: string | undefined,
  /** An agent's reaction: the phrase is `'s agent reacted with`. */
  agent?: boolean,
): { lead: string; keep: string } {
  if (because !== "reaction") return { lead: title, keep: "" };
  // The headline's own phrase is its last one, whatever the name holds.
  const last = title.lastIndexOf(REACTED);
  const owner = AGENT_REACTED.length - REACTED.length;
  const at = agent && title.slice(0, last).endsWith("'s agent") ? last - owner : last;
  return at > 0 ? { lead: title.slice(0, at), keep: title.slice(at) } : { lead: title, keep: "" };
}

/** "and 1 more thread in Inbox" / "and {n} more threads in Inbox". */
export function arrivalMore(n: number): string {
  return n === 1 ? "and 1 more thread in Inbox" : `and ${n} more threads in Inbox`;
}

/** The longest notification body (web push and the system notification). */
export const ARRIVAL_BODY_MAX = 120;

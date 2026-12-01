/**
 * Attention — an Actor's personal debt, computed from interaction state
 * (ADR-0006). Server-absolute: the badge count and popover rows derive from
 * THIS, never from client-side counters.
 *
 * needs-you   an interaction is waiting on the actor right now
 * waiting     the actor participates; someone else is waited on
 * recent      resolved lately, for orientation
 *
 * Agent work (spec §7): the requester waits on a pending or taken item
 * ("waiting on agent"); an answered item whose last message is the agent's
 * needs the requester. An agent writes as its person, so its messages never
 * count as that person having read the thread.
 */
import {
  effectiveAgentWork,
  follows,
  type InteractionState,
  isLive,
  msgNumber,
} from "./interaction";

export interface AttentionRef {
  interaction: InteractionState;
  /** Why it needs the actor (drives the row copy). */
  because:
    | "waiting-on"
    | "mentioned"
    | "thread-reply"
    | "verify"
    | "agent-answered"
    /** Shared with the actor, who has not opened, replied or reacted yet. */
    | "shared"
    /** Waiting bucket only: the actor asked for an agent, which has not answered yet. */
    | "waiting-on-agent";
}

export interface AttentionSets {
  needsYou: AttentionRef[];
  waiting: AttentionRef[];
  recent: InteractionState[];
}

/**
 * The newest message written before following began in this thread: older
 * ones reach people only by the rule they were written under (a Comment's
 * starter heard every reply; mentions in an Edit counted for nobody), so no
 * one gains a row for a message they read long ago. Without a recorded start
 * (a thread from before following, not yet marked) nothing is newer.
 */
function followStart(s: InteractionState): number {
  return s.followFrom ?? s.msgSeq;
}

/**
 * A message the actor has not caught up on: the latest non-system message by
 * someone else (their own agent counts as someone else) comes after both the
 * actor's own last message or reaction and what they last saw by opening it.
 * Only messages since following began count, except for a Comment's starter.
 */
function needsThreadAttention(s: InteractionState, actorId: string): boolean {
  const seen = s.seenUpTo?.[actorId] ?? 0;
  const from = s.kind === "comment" && s.authorId === actorId ? 0 : followStart(s);
  let lastOther = -1;
  let lastSelf = -1;
  for (let i = 0; i < s.thread.length; i++) {
    const m = s.thread[i];
    if (!m || m.system || m.deleted) continue;
    const n = msgNumber(m);
    if (m.authorId === actorId && !m.agent) lastSelf = i;
    else if (n > seen && n > from) lastOther = i;
    // a reaction from the actor also counts as having seen up to this msg
    if (m.reactions) {
      for (const who of Object.values(m.reactions)) {
        if (who.includes(actorId)) lastSelf = Math.max(lastSelf, i);
      }
    }
  }
  return lastOther > lastSelf;
}

/** Was the actor @mentioned after their own latest message/reaction? */
function mentionedUnanswered(s: InteractionState, actorId: string): boolean {
  let lastSelf = -1;
  let lastMention = -1;
  for (let i = 0; i < s.thread.length; i++) {
    const m = s.thread[i];
    if (!m || m.deleted) continue;
    if (m.authorId === actorId && !m.agent) lastSelf = i;
    if (m.reactions) {
      for (const who of Object.values(m.reactions)) {
        if (who.includes(actorId)) lastSelf = Math.max(lastSelf, i);
      }
    }
    // An Edit's mentions count only since following began (they counted for no one before).
    if (s.kind === "change" && msgNumber(m) <= followStart(s)) continue;
    if (!m.system && m.authorId !== actorId && m.body.tokens) {
      for (const t of m.body.tokens) {
        if (t.t === "actor" && t.actorId === actorId) lastMention = i;
      }
    }
  }
  return lastMention > lastSelf;
}

/**
 * The agent answered what this actor asked for, and the thread's latest
 * message is the agent's, not yet reacted to by the actor.
 */
function agentAnsweredFor(s: InteractionState, actorId: string): boolean {
  const w = s.agentWork;
  if (w?.status !== "answered" || w.requestedBy !== actorId) return false;
  for (let i = s.thread.length - 1; i >= 0; i--) {
    const m = s.thread[i];
    if (!m || m.system || m.deleted) continue;
    if (!m.agent) return false;
    const reacted = Object.values(m.reactions ?? {}).some((who) => who.includes(actorId));
    return !reacted;
  }
  return false;
}

/** Why (if at all) this live interaction needs this actor right now. */
export function needsActor(s: InteractionState, actorId: string): AttentionRef["because"] | null {
  if (!isLive(s)) return null;
  if ((s.shareUnseen ?? []).includes(actorId)) return "shared";
  return owedReason(s, actorId);
}

/** What the thread's own state asks of this actor, a share they have not opened aside. */
function owedReason(s: InteractionState, actorId: string): AttentionRef["because"] | null {
  // An Edit ready to verify asks its author to verify, whatever an agent last said.
  if (s.kind === "change" && s.state === "verifying" && s.authorId === actorId) return "verify";
  if (agentAnsweredFor(s, actorId)) return "agent-answered";
  switch (s.kind) {
    case "ask":
      // answered → the ASKER owns confirming/resolving
      if (s.state === "answered") return s.authorId === actorId ? "waiting-on" : null;
      return s.waitingOn.includes(actorId) ? "waiting-on" : null;
    case "change":
      if (s.state === "verifying" && s.authorId === actorId) return "verify";
      if (s.waitingOn.includes(actorId)) return "waiting-on";
      return followedReason(s, actorId);
    case "comment":
      return followedReason(s, actorId);
  }
}

/**
 * A Comment's or Edit's own reasons after the kind's: an unanswered mention
 * reaches the person whatever their follow state; a new message reaches
 * everyone who follows the thread until they open it, reply or react.
 */
function followedReason(s: InteractionState, actorId: string): AttentionRef["because"] | null {
  if (mentionedUnanswered(s, actorId)) return "mentioned";
  if (follows(s, actorId) && needsThreadAttention(s, actorId)) return "thread-reply";
  return null;
}

/**
 * The reasons anyone else may know of: what someone owes by the thread's own
 * state and their own public acts (waited on, verify, an unanswered mention,
 * an agent's answer). What a person has seen or follows is theirs alone, so a
 * new reply (cleared by seeing) and a share (cleared by opening) never place
 * a row in anyone else's list.
 */
const PUBLIC_REASONS = new Set<AttentionRef["because"]>([
  "waiting-on",
  "verify",
  "mentioned",
  "agent-answered",
]);

/** True when anyone is needed for a reason others may know of (the waiting bucket). */
function someoneNeeded(s: InteractionState, participants: Iterable<string>): boolean {
  for (const id of participants) {
    // Past their unopened share: it would hide what they owe until they open it.
    const because = owedReason(s, id);
    if (because && PUBLIC_REASONS.has(because)) return true;
  }
  return false;
}

/**
 * The thread's row in this person's needs-you, by the same rule as their
 * Inbox (an agent's pending work waits, unless someone mentioned them), or
 * null. A notice goes out exactly when this appears or its reason changes.
 */
export function needsYouReason(
  s: InteractionState,
  actorId: string,
  now: number,
): AttentionRef["because"] | null {
  if (!isLive(s)) return null;
  const work = effectiveAgentWork(s, now);
  if (work && work.status !== "answered" && work.requestedBy === actorId)
    return mentionedUnanswered(s, actorId) ? "mentioned" : null;
  return needsActor(s, actorId);
}

export function computeAttention(
  interactions: Iterable<InteractionState>,
  actorId: string,
  now: number,
  recentWindowMs: number,
): AttentionSets {
  const needsYou: AttentionRef[] = [];
  const waiting: AttentionRef[] = [];
  const authoredOpen: AttentionRef[] = [];
  const recent: InteractionState[] = [];

  for (const s of interactions) {
    if (isLive(s)) {
      // Waiting on an agent comes first (spec §7): the requester of pending or
      // taken work waits on it, whoever else wrote since; only someone else's
      // unanswered @mention of them still needs them.
      const work = effectiveAgentWork(s, now);
      if (work && work.status !== "answered" && work.requestedBy === actorId) {
        if (mentionedUnanswered(s, actorId))
          needsYou.push({ interaction: s, because: "mentioned" });
        else waiting.push({ interaction: s, because: "waiting-on-agent" });
        continue;
      }
      const because = needsActor(s, actorId);
      if (because) {
        needsYou.push({ interaction: s, because });
        continue;
      }
      // An open interaction stays in your `waiting` when someone is needed —
      // OR when YOU authored it (F7): an untagged comment waits on nobody, and
      // without this it vanished from its own author's inbox the moment it was
      // posted, reading as data loss from the author's seat. Authored-only
      // continuity rows go in a SECOND bucket so the row cap downstream
      // (MAX_ATTENTION_ROWS slice) evicts them before genuine waited-on work.
      if (s.participants.includes(actorId)) {
        if (someoneNeeded(s, s.participants)) {
          waiting.push({ interaction: s, because: "waiting-on" });
        } else if (s.authorId === actorId || (follows(s, actorId) && s.msgSeq > followStart(s))) {
          // A thread you follow stays in reach once everyone has caught up
          // (seeing it clears a new reply), once it has spoken since
          // following began: a guest who answered it has no other way back.
          authoredOpen.push({ interaction: s, because: "waiting-on" });
        }
      }
      continue;
    }
    if (
      s.resolvedAt !== undefined &&
      now - s.resolvedAt <= recentWindowMs &&
      s.state !== "dropped" &&
      s.participants.includes(actorId)
    ) {
      recent.push(s);
    }
  }

  // oldest debt first — the thing you've been blocking longest leads
  needsYou.sort((a, b) => a.interaction.createdAt - b.interaction.createdAt);
  waiting.sort((a, b) => b.interaction.createdAt - a.interaction.createdAt);
  authoredOpen.sort((a, b) => b.interaction.createdAt - a.interaction.createdAt);
  waiting.push(...authoredOpen);
  recent.sort((a, b) => (b.resolvedAt ?? 0) - (a.resolvedAt ?? 0));
  return { needsYou, waiting, recent };
}

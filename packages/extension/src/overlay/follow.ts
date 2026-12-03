// Following a thread (the reader's own choice): everyone who took part
// follows it and hears its new messages; the header's control stops that for
// one thread, or follows it again. What the reader follows is theirs alone:
// the space tells only them (a by-id read's `following`, their page frames'
// `notFollowing`), and only their own act changes it.
import { FOLLOW_COPY } from "@onlay/render/interaction-view";
import { el } from "./dom";
import type { NoticeTone } from "./notice";

export { FOLLOW_COPY };

/** What the reader follows, by thread, as far as this document has been told. */
export interface FollowStore {
  /** True or false for a thread the reader took part in; undefined when not known (or not theirs). */
  get(id: string): boolean | undefined;
  set(id: string, following: boolean): void;
  /**
   * A page frame's snapshots for this reader: a thread a read by id already
   * said they follow (or not) follows unless the frame names it in
   * `notFollowing`; a frame without that list changes nothing.
   */
  noteFrame(
    snaps: ReadonlyArray<{ id: string; kind: string; participants: readonly string[] }>,
    selfId: string | null,
    notFollowing: readonly string[] | undefined,
    /** The frame could not say (too large): what it holds is not known, not followed. */
    unknown?: boolean,
  ): void;
  /** Another account's: forget everything. */
  clear(): void;
}

export function createFollowStore(): FollowStore {
  const known = new Map<string, boolean>();
  return {
    get: (id) => known.get(id),
    set: (id, following) => {
      known.set(id, following);
    },
    noteFrame(snaps, selfId, notFollowing, unknown) {
      if (selfId === null) return;
      for (const s of snaps) {
        // An Ask is not followed (its attention is its own), so it has no control;
        // a frame that could not say leaves the thread unknown.
        if (unknown || s.kind === "ask" || !s.participants.includes(selfId)) {
          known.delete(s.id);
          continue;
        }
        // Only a server that says it (the list, empty included) keeps a thread's
        // state current, and only once a read by id said it: an older server
        // never makes a control appear.
        if (notFollowing !== undefined && known.has(s.id))
          known.set(s.id, !notFollowing.includes(s.id));
      }
    },
    clear: () => known.clear(),
  };
}

/** The header's follow control: how it reads the state and changes it. */
export interface FollowDeps {
  state(id: string): boolean | undefined;
  /** Ask the space to change it; resolves true once the space did. */
  set(id: string, spaceId: string, following: boolean): Promise<boolean>;
  /** Say the outcome (the overlay's notice, a polite status); a refusal is a problem. */
  say(text: string, tone?: NoticeTone): void;
}

/** Paint the control for the state it would change. */
function paint(btn: HTMLButtonElement, following: boolean): void {
  btn.textContent = following ? FOLLOW_COPY.unfollow : FOLLOW_COPY.follow;
  const description = following ? FOLLOW_COPY.unfollowTitle : FOLLOW_COPY.followTitle;
  btn.title = description;
  btn.setAttribute("aria-description", description);
  btn.dataset.following = following ? "true" : "false";
}

/**
 * Change the reader's follow state for one thread, from a control: only after
 * a trusted click (the caller checks). The store is the one truth: the change
 * is read from it, written to it once the space took it, and the control
 * repaints from it (`onChanged`); the completion touches no control, so one
 * that lands after the control moved on to another thread leaves it as it is.
 */
export function toggleFollow(
  deps: FollowDeps,
  btn: HTMLButtonElement,
  id: string,
  spaceId: string,
  onChanged?: () => void,
): void {
  const now = deps.state(id);
  if (now === undefined) return;
  const next = !now;
  btn.disabled = true;
  const done = (text: string, tone?: NoticeTone): void => {
    btn.disabled = false;
    deps.say(text, tone);
    onChanged?.();
  };
  void deps.set(id, spaceId, next).then(
    (ok) =>
      ok
        ? done(next ? FOLLOW_COPY.following : FOLLOW_COPY.unfollowed)
        : done(FOLLOW_COPY.failed, "problem"),
    () => done(FOLLOW_COPY.failed, "problem"),
  );
}

/**
 * The control for one thread, or null while the reader's state there is not
 * known (they never took part, or no read has said yet). It repaints from the
 * store once a change lands.
 */
export function followButton(
  deps: FollowDeps,
  id: string,
  spaceId: string,
  onChanged?: () => void,
): HTMLButtonElement | null {
  const now = deps.state(id);
  if (now === undefined) return null;
  const btn = el("button", "btn ghost sm follow-btn") as HTMLButtonElement;
  btn.type = "button";
  paint(btn, now);
  btn.addEventListener("click", (e) => {
    if (!e.isTrusted || btn.disabled) return;
    toggleFollow(deps, btn, id, spaceId, () => {
      paintFollow(btn, deps.state(id));
      onChanged?.();
    });
  });
  return btn;
}

/** Keep a long-lived header button in step with the state (the thread panel's). */
export function paintFollow(btn: HTMLButtonElement, following: boolean | undefined): void {
  if (following === undefined) {
    btn.style.display = "none";
    return;
  }
  btn.style.display = "inline-flex";
  if (!btn.disabled) paint(btn, following);
}

// Following a thread (the reader's own choice): everyone who took part
// follows it and hears its new messages; the header's control stops that for
// one thread, or follows it again. What the reader follows is theirs alone:
// the space tells only them (a by-id read's `following`, their page frames'
// `notFollowing`), and only their own act changes it.
import { FOLLOW_COPY } from "@onlay/render/interaction-view";
import { el } from "./dom";

export { FOLLOW_COPY };

/** What the reader follows, by thread, as far as this document has been told. */
export interface FollowStore {
  /** True or false for a thread the reader took part in; undefined when not known (or not theirs). */
  get(id: string): boolean | undefined;
  set(id: string, following: boolean): void;
  /**
   * A page frame's snapshots for this reader: each thread they take part in
   * follows unless the frame names it in `notFollowing`.
   */
  noteFrame(
    snaps: ReadonlyArray<{ id: string; participants: readonly string[] }>,
    selfId: string | null,
    notFollowing: readonly string[] | undefined,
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
    noteFrame(snaps, selfId, notFollowing) {
      if (selfId === null) return;
      const off = new Set(notFollowing ?? []);
      for (const s of snaps) {
        if (s.participants.includes(selfId)) known.set(s.id, !off.has(s.id));
        else known.delete(s.id);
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
  /** Say the outcome (the overlay's toast, a polite status). */
  say(text: string): void;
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
 * Change the reader's follow state from a control: only after a trusted
 * click (the caller checks), the label changes once the space has, and the
 * outcome is said politely.
 */
export function toggleFollow(
  deps: FollowDeps,
  btn: HTMLButtonElement,
  id: string,
  spaceId: string,
  onChanged?: () => void,
): void {
  const next = btn.dataset.following !== "true";
  btn.disabled = true;
  void deps.set(id, spaceId, next).then(
    (ok) => {
      btn.disabled = false;
      if (!ok) {
        deps.say(FOLLOW_COPY.failed);
        return;
      }
      paint(btn, next);
      deps.say(next ? FOLLOW_COPY.following : FOLLOW_COPY.unfollowed);
      onChanged?.();
    },
    () => {
      btn.disabled = false;
      deps.say(FOLLOW_COPY.failed);
    },
  );
}

/**
 * The control for one thread, or null while the reader's state there is not
 * known (they never took part, or no read has said yet).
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
    toggleFollow(deps, btn, id, spaceId, onChanged);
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

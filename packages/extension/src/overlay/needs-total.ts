// The orb's count: everything that needs the person, every space, as the
// service worker's last Inbox read says. Taken only for the person and account
// it was asked for, and still the one signed in when it lands; anything else
// leaves the orb on this page's own count (null).

export interface TotalAsk {
  generation: number | null;
  personId: string | null;
}

/**
 * The count to show, null when there is none to trust, or "late" when the
 * account moved on while it was read (then it changes nothing).
 */
export function needsTotalFrom(
  res: { personId?: string | null; attention?: unknown; needsYouCount?: unknown } | undefined,
  asked: TotalAsk,
  now: TotalAsk,
): number | null | "late" {
  if (asked.generation !== now.generation || asked.personId !== now.personId) return "late";
  if (!res?.attention || now.personId === null || res.personId !== now.personId) return null;
  const n = res.needsYouCount;
  return typeof n === "number" && Number.isInteger(n) && n >= 0 ? n : null;
}

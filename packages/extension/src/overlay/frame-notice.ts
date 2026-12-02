// A notice a child frame asks its tab's top frame to say (overlay/notice.ts:
// only the top frame has the bubble it rises out of). Checked on the way
// through the service worker and again where it is said: the text, cut to the
// notice's length; a time within bounds, else the notice's own; and whether it
// is a problem. Nothing else travels.

const MAX_CHARS = 400;
const MIN_MS = 1000;
const MAX_MS = 10_000;

export interface FrameNotice {
  text: string;
  ms?: number;
  tone?: "problem";
}

export function frameNoticeOf(m: Record<string, unknown>): FrameNotice | null {
  if (typeof m.text !== "string" || m.text === "") return null;
  const ms =
    typeof m.ms === "number" && Number.isFinite(m.ms) && m.ms >= MIN_MS && m.ms <= MAX_MS
      ? m.ms
      : undefined;
  return {
    text: m.text.slice(0, MAX_CHARS),
    ...(ms !== undefined ? { ms } : {}),
    ...(m.tone === "problem" ? { tone: "problem" as const } : {}),
  };
}

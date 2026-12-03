// Where something that rises out of the launcher bubble goes: the arrival
// card, the overlay's notice, and the landing page's copies of them. One rule,
// so a card and a notice never disagree about where the bubble is:
//
// - Above the bubble when it fits, else below it, else beside it (a side only
//   when it has room); aligned with its nearer edge; always wholly on screen.
// - It moves into place out of the bubble (`rise`): up when above it, down
//   when below it (a bubble dragged to the top opens everything under it),
//   sideways when beside it.
// - A small viewport: the same four sides again with no gaps; it covers the
//   bubble only when no spot clear of it exists, and is then clamped on screen.
// - With no bubble on screen, the corner the bubble sits in by default.
// - A notice never covers the card: it goes beside bubble and card together
//   (the card's far side), else beside the bubble clear of the card, else
//   nowhere yet (`null`: it waits for the card to go).
//
// Pure functions of boxes and sizes; the callers measure and paint.

/** Which way it moves into place, out of the bubble. */
export type Rise = "up" | "down" | "left" | "right";

/** A box in viewport coordinates. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Placed {
  left: number;
  top: number;
  rise: Rise;
}

/** Room kept between it, the bubble and the viewport's edges. */
const GAP = 10;
const EDGE = 8;

const overlaps = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * The first spot beside `anchor` that is on screen and clear of every box in
 * `avoid`: above, below, then the sides (the one away from the nearer edge
 * first); with the usual room, then with none. Null when there is none.
 */
function placeClear(
  anchor: Box,
  avoid: readonly Box[],
  w: number,
  h: number,
  vw: number,
  vh: number,
): Placed | null {
  const rightHalf = (anchor.left + anchor.right) / 2 > vw / 2;
  for (const [gap, edge] of [
    [GAP, EDGE],
    [0, 0],
  ] as const) {
    const clampX = (x: number) => Math.min(Math.max(x, edge), Math.max(edge, vw - w - edge));
    const clampY = (y: number) => Math.min(Math.max(y, edge), Math.max(edge, vh - h - edge));
    const alignedX = clampX(rightHalf ? anchor.right - w : anchor.left);
    const midY = clampY((anchor.top + anchor.bottom) / 2 - h / 2);
    const left: Placed = { left: anchor.left - gap - w, top: midY, rise: "left" };
    const right: Placed = { left: anchor.right + gap, top: midY, rise: "right" };
    const tries: Placed[] = [
      { left: alignedX, top: anchor.top - gap - h, rise: "up" },
      { left: alignedX, top: anchor.bottom + gap, rise: "down" },
      ...(rightHalf ? [left, right] : [right, left]),
    ];
    for (const p of tries) {
      const box = { left: p.left, top: p.top, right: p.left + w, bottom: p.top + h };
      const onScreen =
        box.left >= edge && box.top >= edge && box.right <= vw - edge && box.bottom <= vh - edge;
      if (onScreen && avoid.every((b) => !overlaps(box, b))) return p;
    }
  }
  return null;
}

/** A `w`×`h` card beside a bubble at `orb` in a `vw`×`vh` viewport. */
export function placeArrival(orb: Box, w: number, h: number, vw: number, vh: number): Placed {
  const clear = placeClear(orb, [orb], w, h, vw, vh);
  if (clear) return clear;
  // No spot clear of the bubble: on screen, as near it as fits.
  const rightHalf = (orb.left + orb.right) / 2 > vw / 2;
  return {
    left: Math.min(Math.max(rightHalf ? orb.right - w : orb.left, 0), Math.max(0, vw - w)),
    top: Math.min(Math.max(orb.top - GAP - h, 0), Math.max(0, vh - h)),
    rise: "up",
  };
}

/** With no bubble on screen: the corner it sits in by default, rising up. */
export function arrivalFallback(w: number, h: number, vw: number, vh: number): Placed {
  return { left: Math.max(EDGE, vw - w - 18), top: Math.max(EDGE, vh - h - 74), rise: "up" };
}

/**
 * A `w`×`h` notice: beside the bubble; with a card up, beside bubble and card
 * together (the card's far side), else beside the bubble clear of the card,
 * else null (it waits until the card is gone); with neither, the default
 * corner.
 */
export function placeNotice(
  orb: Box | null,
  card: Box | null,
  w: number,
  h: number,
  vw: number,
  vh: number,
): Placed | null {
  if (!card) return orb ? placeArrival(orb, w, h, vw, vh) : arrivalFallback(w, h, vw, vh);
  const avoid = orb ? [orb, card] : [card];
  const both = orb
    ? {
        left: Math.min(orb.left, card.left),
        top: Math.min(orb.top, card.top),
        right: Math.max(orb.right, card.right),
        bottom: Math.max(orb.bottom, card.bottom),
      }
    : card;
  return (
    placeClear(both, avoid, w, h, vw, vh) ?? (orb ? placeClear(orb, avoid, w, h, vw, vh) : null)
  );
}

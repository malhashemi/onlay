// Where something that rises out of the launcher bubble goes: the arrival
// card, the overlay's notice, and the landing page's copies of them. One rule,
// so a card and a notice never disagree about where the bubble is:
//
// - Above the bubble when it fits, else below it, else beside it; aligned with
//   its nearer edge; always wholly on screen.
// - It moves into place out of the bubble (`rise`): up when above it, down
//   when below it (a bubble dragged to the top opens everything under it),
//   sideways when beside it.
// - With no bubble on screen, the corner the bubble sits in by default.
// - A notice with a card up is placed beside bubble and card together, which
//   puts it on the card's far side from the bubble and over neither.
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

/** A `w`×`h` card beside a bubble at `orb` in a `vw`×`vh` viewport. */
export function placeArrival(orb: Box, w: number, h: number, vw: number, vh: number): Placed {
  const clampX = (x: number) => Math.min(Math.max(x, EDGE), Math.max(EDGE, vw - w - EDGE));
  const clampY = (y: number) => Math.min(Math.max(y, EDGE), Math.max(EDGE, vh - h - EDGE));
  const rightHalf = (orb.left + orb.right) / 2 > vw / 2;
  const alignedX = clampX(rightHalf ? orb.right - w : orb.left);
  if (orb.top - GAP - h >= EDGE) return { left: alignedX, top: orb.top - GAP - h, rise: "up" };
  if (orb.bottom + GAP + h <= vh - EDGE)
    return { left: alignedX, top: orb.bottom + GAP, rise: "down" };
  const side = rightHalf ? orb.left - GAP - w : orb.right + GAP;
  return {
    left: clampX(side),
    top: clampY((orb.top + orb.bottom) / 2 - h / 2),
    rise: rightHalf ? "left" : "right",
  };
}

/** With no bubble on screen: the corner it sits in by default, rising up. */
export function arrivalFallback(w: number, h: number, vw: number, vh: number): Placed {
  return { left: Math.max(EDGE, vw - w - 18), top: Math.max(EDGE, vh - h - 74), rise: "up" };
}

/**
 * A `w`×`h` notice: beside the bubble; with a card up, beside bubble and card
 * together (the card's far side); with neither, the default corner.
 */
export function placeNotice(
  orb: Box | null,
  card: Box | null,
  w: number,
  h: number,
  vw: number,
  vh: number,
): Placed {
  const from =
    orb && card
      ? {
          left: Math.min(orb.left, card.left),
          top: Math.min(orb.top, card.top),
          right: Math.max(orb.right, card.right),
          bottom: Math.max(orb.bottom, card.bottom),
        }
      : (orb ?? card);
  return from ? placeArrival(from, w, h, vw, vh) : arrivalFallback(w, h, vw, vh);
}

// The one placement rule for what rises out of the launcher bubble (the
// arrival card, the notice, and the landing page's copies): wholly on screen,
// never over the bubble, rising from the bubble's side; a notice with a card up
// on the card's far side.
import { describe, expect, test } from "bun:test";
import { arrivalFallback, placeArrival, placeNotice } from "./arrival-place";

const S = 46;
const at = (left: number, top: number) => ({ left, top, right: left + S, bottom: top + S });
const overlaps = (
  a: { left: number; top: number; right: number; bottom: number },
  b: { left: number; top: number; right: number; bottom: number },
) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

describe("the arrival card's place", () => {
  test("above the orb when it fits, aligned with its nearer edge, else below or beside", () => {
    const orb = { left: 1130, top: 730, right: 1176, bottom: 776 };
    expect(placeArrival(orb, 320, 120, 1200, 800)).toEqual({ left: 856, top: 600, rise: "up" });
    const topLeft = { left: 10, top: 10, right: 56, bottom: 56 };
    expect(placeArrival(topLeft, 320, 120, 1200, 800)).toEqual({
      left: 10,
      top: 66,
      rise: "down",
    });
    const tiny = placeArrival({ left: 600, top: 40, right: 646, bottom: 86 }, 320, 120, 700, 140);
    expect(tiny.left + 320).toBeLessThanOrEqual(700 - 8);
    expect(tiny.top).toBeGreaterThanOrEqual(8);
    expect(tiny.rise).toBe("left");
  });

  // The bubble dragged anywhere: the card is wholly on screen, never over the
  // bubble, and rises from the bubble's side of it (down from a bubble at the top).
  const VW = 1280;
  const VH = 800;
  const spots = {
    "top-left": { orb: at(0, 0), rise: "down" },
    "top-right": { orb: at(VW - S, 0), rise: "down" },
    "top centre": { orb: at(VW / 2 - S / 2, 0), rise: "down" },
    "bottom-left": { orb: at(0, VH - S), rise: "up" },
    "bottom-right": { orb: at(VW - S, VH - S), rise: "up" },
    "bottom centre": { orb: at(VW / 2 - S / 2, VH - S), rise: "up" },
    "left edge": { orb: at(0, VH / 2 - S / 2), rise: "up" },
    "right edge": { orb: at(VW - S, VH / 2 - S / 2), rise: "up" },
  } as const;
  for (const [name, spot] of Object.entries(spots)) {
    for (const h of [120, 240]) {
      test(`a bubble at the ${name}: a ${h}px card is on screen, clear of it, rising ${spot.rise}`, () => {
        const p = placeArrival(spot.orb, 320, h, VW, VH);
        expect(p.left).toBeGreaterThanOrEqual(0);
        expect(p.top).toBeGreaterThanOrEqual(0);
        expect(p.left + 320).toBeLessThanOrEqual(VW);
        expect(p.top + h).toBeLessThanOrEqual(VH);
        const clear =
          p.left + 320 <= spot.orb.left ||
          p.left >= spot.orb.right ||
          p.top + h <= spot.orb.top ||
          p.top >= spot.orb.bottom;
        expect(clear).toBe(true);
        expect(p.rise).toBe(spot.rise);
      });
    }
  }

  test("too short for above or below: beside the bubble, sliding out of it", () => {
    const left = placeArrival(at(0, 40), 320, 120, 900, 140);
    expect(left.rise).toBe("right");
    expect(left.left).toBeGreaterThanOrEqual(S);
    const right = placeArrival(at(900 - S, 40), 320, 120, 900, 140);
    expect(right.rise).toBe("left");
    expect(right.left + 320).toBeLessThanOrEqual(900 - S);
  });

  test("with no bubble on screen, the default corner, rising up", () => {
    expect(arrivalFallback(320, 120, 1280, 800)).toEqual({ left: 942, top: 606, rise: "up" });
  });
});

describe("the notice's place", () => {
  test("with an arrival card up, it sits on the card's far side, over neither", () => {
    const orb = at(1280 - 18 - S, 800 - 18 - S);
    const card = { left: 940, top: 560, right: 1260, bottom: 706, width: 320, height: 146 };
    const p = placeNotice(orb, card, 300, 40, 1280, 800);
    if (!p) throw new Error("no place for the notice");
    const rect = { left: p.left, top: p.top, right: p.left + 300, bottom: p.top + 40 };
    expect(overlaps(rect, card)).toBe(false);
    expect(overlaps(rect, orb)).toBe(false);
    expect(rect.bottom).toBeLessThanOrEqual(card.top);
    // A bubble at the top: the card opens under it, the notice under the card.
    const top = at(600, 0);
    const under = { left: 600, top: 56, right: 920, bottom: 202, width: 320, height: 146 };
    const q = placeNotice(top, under, 300, 40, 1280, 800);
    if (!q) throw new Error("no place for the notice");
    expect(q.top).toBeGreaterThanOrEqual(under.bottom);
    expect(q.rise).toBe("down");
  });

  test("with no card up, the card's own place", () => {
    const orb = at(600, 0);
    expect(placeNotice(orb, null, 300, 40, 1280, 800)).toEqual(
      placeArrival(orb, 300, 40, 1280, 800),
    );
    expect(placeNotice(null, null, 300, 40, 1280, 800)).toEqual(
      arrivalFallback(300, 40, 1280, 800),
    );
  });
});

describe("small viewports: never over the bubble or the card while there is room", () => {
  type Box = { left: number; top: number; right: number; bottom: number };
  /** Is there any spot for a w×h box inside the viewport clear of every box in `avoid`? */
  const roomFor = (avoid: Box[], w: number, h: number, vw: number, vh: number) => {
    for (let y = 0; y + h <= vh; y += 2)
      for (let x = 0; x + w <= vw; x += 2) {
        const r = { left: x, top: y, right: x + w, bottom: y + h };
        if (avoid.every((b) => !overlaps(r, b))) return true;
      }
    return false;
  };
  const boxOf = (p: { left: number; top: number }, w: number, h: number) => ({
    left: p.left,
    top: p.top,
    right: p.left + w,
    bottom: p.top + h,
  });

  test("a 320 × 106 card over a centred bubble at 420 × 200, and others: clear of the bubble when room exists", () => {
    const sizes: Array<[number, number]> = [
      [420, 200],
      [420, 280],
      [360, 220],
      [700, 140],
      [340, 400],
      [500, 160],
    ];
    for (const [vw, vh] of sizes) {
      const spots = [
        at(vw / 2 - S / 2, vh / 2 - S / 2),
        at(0, 0),
        at(vw - S, 0),
        at(0, vh - S),
        at(vw - S, vh - S),
        at(vw / 2 - S / 2, 0),
        at(0, vh / 2 - S / 2),
      ];
      for (const orb of spots) {
        for (const [w, h] of [
          [320, 106],
          [300, 40],
        ] as Array<[number, number]>) {
          const p = placeArrival(orb, w, h, vw, vh);
          const r = boxOf(p, w, h);
          const where = `${vw}×${vh}, bubble ${orb.left},${orb.top}, ${w}×${h}`;
          expect(r.left, where).toBeGreaterThanOrEqual(0);
          expect(r.top, where).toBeGreaterThanOrEqual(0);
          expect(r.right, where).toBeLessThanOrEqual(vw);
          expect(r.bottom, where).toBeLessThanOrEqual(vh);
          if (roomFor([orb], w, h, vw, vh)) expect(overlaps(r, orb), where).toBe(false);
        }
      }
    }
  });

  test("a notice never covers the card: clear of both, or it waits", () => {
    // At 420 × 280 a card under a bubble at the top, and a notice.
    const orb = at(187, 8);
    const card = placeArrival(orb, 320, 106, 420, 280);
    const cardBox = boxOf(card, 320, 106);
    const p = placeNotice(orb, cardBox, 300, 40, 420, 280);
    expect(p).not.toBeNull();
    if (p) {
      expect(overlaps(boxOf(p, 300, 40), cardBox)).toBe(false);
      expect(overlaps(boxOf(p, 300, 40), orb)).toBe(false);
    }
    // No room clear of both (330 × 140, bubble in the middle): it waits for the card to go.
    const tight = at(142, 47);
    const tightCard = boxOf(placeArrival(tight, 320, 106, 330, 140), 320, 106);
    expect(roomFor([tight, tightCard], 300, 40, 330, 140)).toBe(false);
    expect(placeNotice(tight, tightCard, 300, 40, 330, 140)).toBeNull();
    // Over a range of viewports, whatever it returns covers neither.
    for (const [vw, vh] of [
      [420, 280],
      [420, 320],
      [600, 260],
      [1280, 800],
    ] as Array<[number, number]>) {
      for (const o of [
        at(vw / 2 - S / 2, vh / 2 - S / 2),
        at(vw - S - 18, vh - S - 18),
        at(0, 0),
      ]) {
        const c = boxOf(placeArrival(o, 320, 106, vw, vh), 320, 106);
        const n = placeNotice(o, c, 300, 40, vw, vh);
        if (n) {
          expect(overlaps(boxOf(n, 300, 40), c), `${vw}×${vh}`).toBe(false);
          expect(overlaps(boxOf(n, 300, 40), o), `${vw}×${vh}`).toBe(false);
        } else expect(roomFor([o, c], 300, 40, vw, vh), `${vw}×${vh}`).toBe(false);
      }
    }
  });
});

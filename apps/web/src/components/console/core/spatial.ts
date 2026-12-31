/**
 * Spatial navigation, pure geometry.
 *
 * The Console never keeps an index per screen: every focusable element is a
 * rectangle, and a direction picks the best rectangle on that side. A new
 * screen is navigable the moment its buttons are on the page.
 *
 * Scoring follows the "beam" rule consoles use: a candidate that overlaps the
 * origin on the cross axis (it sits in the same row for left/right, the same
 * column for up/down) always beats one that does not, then the nearest wins.
 */

export type Direction = "left" | "right" | "up" | "down";

export interface Rect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** How much a diagonal step costs against a straight one. */
const CROSS_WEIGHT = 2.5;
/** Rectangles that touch or overlap by less than this are not "in a direction". */
const EPSILON = 1;

function center(rect: Rect): { x: number; y: number } {
  return { x: (rect.left + rect.right) / 2, y: (rect.top + rect.bottom) / 2 };
}

/** Distance from the origin's leading edge to the candidate's near edge; negative when behind. */
function primaryDistance(from: Rect, to: Rect, direction: Direction): number {
  switch (direction) {
    case "right":
      return to.left - from.right;
    case "left":
      return from.left - to.right;
    case "down":
      return to.top - from.bottom;
    case "up":
      return from.top - to.bottom;
  }
}

function isBeyond(from: Rect, to: Rect, direction: Direction): boolean {
  const a = center(from);
  const b = center(to);
  switch (direction) {
    case "right":
      return b.x > a.x + EPSILON && to.right > from.right + EPSILON;
    case "left":
      return b.x < a.x - EPSILON && to.left < from.left - EPSILON;
    case "down":
      return b.y > a.y + EPSILON && to.bottom > from.bottom + EPSILON;
    case "up":
      return b.y < a.y - EPSILON && to.top < from.top - EPSILON;
  }
}

/** Overlap of the two rectangles on the axis perpendicular to the move, in px. */
export function crossOverlap(from: Rect, to: Rect, direction: Direction): number {
  if (direction === "left" || direction === "right") {
    return Math.min(from.bottom, to.bottom) - Math.max(from.top, to.top);
  }
  return Math.min(from.right, to.right) - Math.max(from.left, to.left);
}

function crossOffset(from: Rect, to: Rect, direction: Direction): number {
  const a = center(from);
  const b = center(to);
  return direction === "left" || direction === "right" ? Math.abs(a.y - b.y) : Math.abs(a.x - b.x);
}

/**
 * Index of the best candidate in `direction`, or -1 when nothing lies that
 * way. A press against an edge is a no-op, never a wrap: the ring must not
 * teleport across the screen.
 */
export function pickInDirection(from: Rect, candidates: readonly Rect[], direction: Direction): number {
  let best = -1;
  let bestScore = Number.POSITIVE_INFINITY;
  let bestInBeam = false;
  for (let index = 0; index < candidates.length; index += 1) {
    const candidate = candidates[index];
    if (!isBeyond(from, candidate, direction)) continue;
    const inBeam = crossOverlap(from, candidate, direction) > EPSILON;
    const distance = Math.max(0, primaryDistance(from, candidate, direction));
    const score = inBeam
      ? distance + crossOffset(from, candidate, direction) * 0.05
      : distance + crossOffset(from, candidate, direction) * CROSS_WEIGHT;
    if (inBeam && !bestInBeam) {
      best = index;
      bestScore = score;
      bestInBeam = true;
      continue;
    }
    if (inBeam === bestInBeam && score < bestScore) {
      best = index;
      bestScore = score;
    }
  }
  return best;
}

/**
 * Where a track must sit so `item` is on screen. `nearest` moves the least;
 * `start` pins the item at the leading padding (a rail); `center` centres it.
 * Positions are along one axis, in track coordinates.
 */
export function trackOffset(input: {
  current: number;
  itemStart: number;
  itemSize: number;
  viewport: number;
  content: number;
  align: "nearest" | "start" | "center";
  padStart?: number;
  padEnd?: number;
}): number {
  const { current, itemStart, itemSize, viewport, content, align } = input;
  const padStart = input.padStart ?? 0;
  const padEnd = input.padEnd ?? 0;
  const max = Math.max(0, content - viewport);
  let next = current;
  if (align === "start") {
    next = itemStart - padStart;
  } else if (align === "center") {
    next = itemStart + itemSize / 2 - viewport / 2;
  } else {
    const itemEnd = itemStart + itemSize;
    if (itemStart - padStart < current) next = itemStart - padStart;
    else if (itemEnd + padEnd > current + viewport) next = itemEnd + padEnd - viewport;
  }
  return Math.min(max, Math.max(0, next));
}

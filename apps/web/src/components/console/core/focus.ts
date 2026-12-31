import { pickInDirection, trackOffset, type Direction, type Rect } from "./spatial";

/**
 * DOM side of the Console focus model.
 *
 * - A focusable is any element carrying `data-cx-focus`. It takes real DOM
 *   focus, so `:focus` draws the ring and a screen reader follows the pad.
 * - `data-cx-group`: a container that remembers its last focused child; coming
 *   back into the group lands on that child (a rail keeps its position).
 * - `data-cx-contain="x|y|both"`: moves on that axis never leave the container.
 * - `data-cx-track="x|y"`: a transform-driven scroller. Its parent is the
 *   viewport; the track is translated so the focused element stays on screen.
 *   Only `transform` moves, so scrolling stays on the compositor.
 * - `data-cx-snap`: the block a track brings on screen instead of the focused
 *   element itself (a whole rail with its heading, a settings group).
 */

export const FOCUSABLE_SELECTOR = "[data-cx-focus]";

export type MoveHandler = (direction: Direction) => boolean;

const moveHandlers = new WeakMap<HTMLElement, MoveHandler>();
const groupMemory = new WeakMap<HTMLElement, HTMLElement>();

/** Let one focusable consume directions itself (a slider, a stepper). */
export function setMoveHandler(element: HTMLElement | null, handler: MoveHandler | null): void {
  if (!element) return;
  if (handler) moveHandlers.set(element, handler);
  else moveHandlers.delete(element);
}

function isAvailable(element: HTMLElement): boolean {
  if (!element.isConnected) return false;
  if (element.closest("[hidden], [inert]")) return false;
  if (typeof element.getClientRects === "function" && element.getClientRects().length === 0) {
    // jsdom has no layout: every element reports no boxes. Treat it as visible.
    return !hasLayout(element);
  }
  return true;
}

let layoutProbe: boolean | null = null;
/** False under jsdom, where every rectangle is empty. */
function hasLayout(element: HTMLElement): boolean {
  if (layoutProbe !== null) return layoutProbe;
  const root = element.ownerDocument.documentElement;
  layoutProbe = root.getClientRects().length > 0;
  return layoutProbe;
}

export function focusablesIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(isAvailable);
}

/** The focused element when it belongs to `root`. */
export function currentFocus(root: HTMLElement): HTMLElement | null {
  const active = root.ownerDocument.activeElement;
  if (active instanceof HTMLElement && root.contains(active) && active.matches(FOCUSABLE_SELECTOR)) return active;
  return null;
}

function toRect(element: HTMLElement): Rect {
  const box = element.getBoundingClientRect();
  return { left: box.left, top: box.top, right: box.right, bottom: box.bottom };
}

export function focusElement(element: HTMLElement | null, options: { instant?: boolean } = {}): boolean {
  if (!element || !isAvailable(element)) return false;
  try {
    element.focus({ preventScroll: true });
  } catch {
    return false;
  }
  reveal(element, options.instant);
  return true;
}

/** `data-cx-autofocus` first, then the first focusable. */
export function focusDefault(root: HTMLElement, options: { instant?: boolean } = {}): boolean {
  const preferred = Array.from(root.querySelectorAll<HTMLElement>("[data-cx-autofocus]")).find(isAvailable);
  const target = preferred ?? focusablesIn(root)[0] ?? null;
  return focusElement(target, options);
}

function containerFor(from: HTMLElement, direction: Direction, root: HTMLElement): HTMLElement {
  const axis = direction === "left" || direction === "right" ? "x" : "y";
  let node: HTMLElement | null = from.parentElement;
  while (node && node !== root) {
    const contain = node.dataset.cxContain;
    if (contain === "both" || contain === axis) return node;
    node = node.parentElement;
  }
  return root;
}

/** Remember the focused child of every group it sits in. Call on `focusin`. */
export function rememberFocus(target: HTMLElement): void {
  let group = target.closest<HTMLElement>("[data-cx-group]");
  while (group) {
    groupMemory.set(group, target);
    group = group.parentElement?.closest<HTMLElement>("[data-cx-group]") ?? null;
  }
}

function resolveGroupEntry(target: HTMLElement, from: HTMLElement): HTMLElement {
  const group = target.closest<HTMLElement>("[data-cx-group]");
  if (!group || group.contains(from)) return target;
  const remembered = groupMemory.get(group);
  if (remembered && group.contains(remembered) && isAvailable(remembered)) return remembered;
  const preferred = Array.from(group.querySelectorAll<HTMLElement>("[data-cx-entry], [data-cx-autofocus]")).find(isAvailable);
  return preferred ?? target;
}

/**
 * Move the ring one step. Returns the element that now has it, or `null` when
 * the press ran into an edge (the caller plays the "bump" cue).
 */
export function moveFocus(root: HTMLElement, direction: Direction): HTMLElement | null {
  const from = currentFocus(root);
  if (!from) return focusDefault(root) ? currentFocus(root) : null;
  if (moveHandlers.get(from)?.(direction)) return from;

  const scope = containerFor(from, direction, root);
  if (!hasLayout(from)) {
    // No layout (unit tests): document order stands in for geometry.
    const ordered = focusablesIn(scope);
    const step = direction === "right" || direction === "down" ? 1 : -1;
    const next = ordered[ordered.indexOf(from) + step] ?? null;
    if (!next) return null;
    const entry = resolveGroupEntry(next, from);
    return focusElement(entry) ? entry : null;
  }

  // A scroller is walked to its end before the ring leaves it: content that
  // slid under a fixed bar is still "the row above", and the bar is not.
  const origin = toRect(from);
  for (const pool of poolsFor(from, direction, scope)) {
    const candidates: HTMLElement[] = [];
    const rects: Rect[] = [];
    for (const element of focusablesIn(pool)) {
      if (element === from) continue;
      const rect = reachableRect(element, from);
      if (!rect) continue;
      candidates.push(element);
      rects.push(rect);
    }
    const index = pickInDirection(origin, rects, direction);
    const picked = index >= 0 ? candidates[index] : undefined;
    if (!picked) continue;
    const target = resolveGroupEntry(picked, from);
    return focusElement(target) ? target : null;
  }
  return null;
}

/** The scrollers on the move's axis that hold `from`, innermost first, then the scope. */
function poolsFor(from: HTMLElement, direction: Direction, scope: HTMLElement): HTMLElement[] {
  const axis = direction === "left" || direction === "right" ? "x" : "y";
  const pools: HTMLElement[] = [];
  let track = from.parentElement?.closest<HTMLElement>("[data-cx-track]") ?? null;
  while (track && track !== scope && scope.contains(track)) {
    if ((track.dataset.cxTrack === "x" ? "x" : "y") === axis) pools.push(track);
    track = track.parentElement?.closest<HTMLElement>("[data-cx-track]") ?? null;
  }
  pools.push(scope);
  return pools;
}

/**
 * Where a candidate can be reached from `from`. Inside a scroller the ring is
 * not in, only the part of it that is on screen counts, and one that has
 * scrolled out of view is not a candidate at all. Inside a scroller the ring
 * shares, off-screen content is exactly what a move is meant to reach.
 */
function reachableRect(element: HTMLElement, from: HTMLElement): Rect | null {
  let rect = toRect(element);
  let track = element.parentElement?.closest<HTMLElement>("[data-cx-track]") ?? null;
  while (track) {
    const viewport = track.parentElement;
    if (!viewport) break;
    if (!track.contains(from)) {
      const box = viewport.getBoundingClientRect();
      if (track.dataset.cxTrack === "x") {
        rect = { ...rect, left: Math.max(rect.left, box.left), right: Math.min(rect.right, box.right) };
        if (rect.right - rect.left < 1) return null;
      } else {
        rect = { ...rect, top: Math.max(rect.top, box.top), bottom: Math.min(rect.bottom, box.bottom) };
        if (rect.bottom - rect.top < 1) return null;
      }
    }
    track = viewport.closest<HTMLElement>("[data-cx-track]");
  }
  return rect;
}

/* --------------------------------- tracks --------------------------------- */

function px(value: string): number {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function trackPosition(track: HTMLElement): number {
  return px(track.dataset.cxOffset ?? "0");
}

export function setTrackPosition(track: HTMLElement, value: number, instant = false): void {
  const axis = track.dataset.cxTrack === "x" ? "x" : "y";
  const viewport = track.parentElement;
  if (!viewport) return;
  const content = axis === "x" ? track.scrollWidth : track.scrollHeight;
  const size = axis === "x" ? viewport.clientWidth : viewport.clientHeight;
  const next = Math.round(Math.min(Math.max(0, content - size), Math.max(0, value)));
  if (next === trackPosition(track) && track.style.transform) return;
  track.dataset.cxOffset = String(next);
  if (instant) {
    track.style.transition = "none";
    track.style.transform = axis === "x" ? `translate3d(${-next}px,0,0)` : `translate3d(0,${-next}px,0)`;
    void track.offsetWidth;
    track.style.transition = "";
  } else {
    track.style.transform = axis === "x" ? `translate3d(${-next}px,0,0)` : `translate3d(0,${-next}px,0)`;
  }
  viewport.dataset.cxAtStart = next <= 0 ? "true" : "false";
  viewport.dataset.cxAtEnd = next >= content - size - 1 ? "true" : "false";
}

/** Bring `element` on screen in every track that holds it, innermost first. */
export function reveal(element: HTMLElement, instant = false): void {
  let track = element.closest<HTMLElement>("[data-cx-track]");
  while (track) {
    const viewport = track.parentElement;
    if (!viewport) break;
    const axis = track.dataset.cxTrack === "x" ? "x" : "y";
    const snap = element.closest<HTMLElement>("[data-cx-snap]");
    const target = snap && track.contains(snap) && snap !== track ? snap : element;
    const trackBox = track.getBoundingClientRect();
    const box = target.getBoundingClientRect();
    const style = getComputedStyle(viewport);
    const next = trackOffset({
      current: trackPosition(track),
      itemStart: axis === "x" ? box.left - trackBox.left : box.top - trackBox.top,
      itemSize: axis === "x" ? box.width : box.height,
      viewport: axis === "x" ? viewport.clientWidth : viewport.clientHeight,
      content: axis === "x" ? track.scrollWidth : track.scrollHeight,
      align: (track.dataset.cxAlign as "nearest" | "start" | "center" | undefined) ?? "nearest",
      padStart: px(axis === "x" ? style.scrollPaddingLeft : style.scrollPaddingTop),
      padEnd: px(axis === "x" ? style.scrollPaddingRight : style.scrollPaddingBottom),
    });
    setTrackPosition(track, next, instant);
    track = viewport.closest<HTMLElement>("[data-cx-track]");
  }
}

/** Tests reset the cached layout probe between environments. */
export function resetFocusProbe(): void {
  layoutProbe = null;
}

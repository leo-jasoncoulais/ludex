import type { MotionProps } from "motion/react";

/**
 * Shared motion tokens for the JS-driven transitions. `styles/index.css`
 * carries the same values as `--ease`, `--ease-out` and `--dur-1..3`.
 */

/** One cubic-bezier, in the order CSS takes it. */
export type Ease = readonly [number, number, number, number];

/** cubic-bezier(0.16, 1, 0.3, 1) — the CSS `--ease-out` token. */
export const EASE_OUT: Ease = [0.16, 1, 0.3, 1];

/** cubic-bezier(0.2, 0.6, 0.2, 1) — the CSS `--ease` token. */
export const EASE_STANDARD: Ease = [0.2, 0.6, 0.2, 1];

/** Seconds, because Motion speaks seconds (`--dur-1`, `--dur-2`, `--dur-3`). */
export const MOTION_DURATION = {
  fast: 0.12,
  base: 0.18,
  slow: 0.24,
  exit: 0.14,
} as const;

/** The one fade kept under reduced motion, in seconds (`--dur-1`). */
export const REDUCED_FADE = 0.12;

export type RevealOptions = {
  /** Vertical travel before settling, in px. 0 keeps the element still. */
  y?: number;
  /** Starting scale. 1 keeps the element still. */
  scale?: number;
  /** Final opacity. */
  opacity?: number;
  /** Seconds before the cue starts. */
  delay?: number;
  /** Seconds the cue takes; defaults to `--dur-3`. */
  duration?: number;
  /** Mount already settled. */
  settled?: boolean;
};

export type Reveal = Pick<MotionProps, "initial" | "animate" | "transition">;

/**
 * Motion props for one entrance cue. Under reduced motion the element only
 * fades in place: no travel, no scale.
 */
export function reveal(reduce: boolean | null | undefined, options: RevealOptions = {}): Reveal {
  const { y = 0, scale = 1, opacity = 1, delay = 0, duration = MOTION_DURATION.slow, settled = false } = options;
  const target = { opacity, y: 0, scale: 1 };
  if (settled) return { initial: false, animate: target, transition: { duration: 0 } };
  if (reduce) return { initial: { opacity: 0 }, animate: { opacity }, transition: { duration: REDUCED_FADE } };
  return { initial: { opacity: 0, y, scale }, animate: target, transition: { duration, delay, ease: EASE_OUT } };
}

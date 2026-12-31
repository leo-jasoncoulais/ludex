import { createStore, useStore } from "./store";
import type { PadKey } from "./pad";

/** One entry of the button legend at the bottom of the screen. */
export interface Hint {
  /** `dpad` draws the cross; several keys draw side by side (LB RB). */
  keys: readonly PadKey[] | "dpad";
  label: string;
}

interface LegendEntry {
  order: number;
  hints: readonly Hint[];
}

const entries = createStore<readonly LegendEntry[]>([]);

/**
 * The legend shows the hints of the scope that owns the input right now: the
 * most recently mounted active scope, the same rule the input provider uses.
 */
export function publishHints(order: number, hints: readonly Hint[] | null): void {
  entries.set((current) => {
    const rest = current.filter((entry) => entry.order !== order);
    return hints ? [...rest, { order, hints }] : rest;
  });
}

export function useLegendHints(): readonly Hint[] {
  const all = useStore(entries);
  let top: LegendEntry | null = null;
  for (const entry of all) if (!top || entry.order > top.order) top = entry;
  return top?.hints ?? [];
}

let sequence = 0;
/** Mount order of a scope; later scopes sit on top. */
export function nextScopeOrder(): number {
  sequence += 1;
  return sequence;
}

/** Tests start from an empty legend. */
export function resetLegend(): void {
  entries.set([]);
}

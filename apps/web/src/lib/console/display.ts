import { useMemo, useSyncExternalStore } from "react";

/**
 * Console display settings: how large the interface is drawn and how wide the
 * safe band is. Both are device choices (a TV differs from a monitor), stored
 * locally, shared by the first-run screen, Settings and the shell.
 */

export const UI_SCALES = ["compact", "standard", "large"] as const;
export type UiScale = (typeof UI_SCALES)[number];

export const UNDERSCANS = ["standard", "wide", "max"] as const;
export type Underscan = (typeof UNDERSCANS)[number];

export interface ConsoleDisplay {
  uiScale: UiScale;
  underscan: Underscan;
}

export const DEFAULT_DISPLAY: ConsoleDisplay = { uiScale: "standard", underscan: "standard" };

const STORAGE_KEY = "ludex.console.display";

export const UI_SCALE_VALUE: Record<UiScale, number> = {
  compact: 0.9,
  standard: 1,
  large: 1.1,
};

/** Percent of the screen a TV may crop on each side. */
export const UNDERSCAN_VALUE: Record<Underscan, number> = {
  standard: 5,
  wide: 7,
  max: 9,
};

export function uiScaleLabel(scale: UiScale): string {
  return `${Math.round(UI_SCALE_VALUE[scale] * 100)}%`;
}

export function underscanLabel(underscan: Underscan): string {
  return `${UNDERSCAN_VALUE[underscan]}%`;
}

export function cycleValue<T extends string>(values: readonly T[], current: T, delta: -1 | 1): T {
  const index = Math.max(0, values.indexOf(current));
  const next = (index + delta + values.length) % values.length;
  return values[next] ?? current;
}

/** Step without wrapping: a stepper row stops at its ends. */
export function stepValue<T extends string>(values: readonly T[], current: T, delta: -1 | 1): T {
  const index = Math.max(0, values.indexOf(current));
  return values[Math.min(values.length - 1, Math.max(0, index + delta))] ?? current;
}

export function sanitizeDisplay(value: unknown): ConsoleDisplay {
  const parsed = (value && typeof value === "object" ? value : {}) as Partial<ConsoleDisplay>;
  return {
    uiScale: UI_SCALES.includes(parsed.uiScale as UiScale) ? (parsed.uiScale as UiScale) : DEFAULT_DISPLAY.uiScale,
    underscan: UNDERSCANS.includes(parsed.underscan as Underscan)
      ? (parsed.underscan as Underscan)
      : DEFAULT_DISPLAY.underscan,
  };
}

function read(): ConsoleDisplay {
  if (typeof localStorage === "undefined") return DEFAULT_DISPLAY;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? sanitizeDisplay(JSON.parse(raw)) : DEFAULT_DISPLAY;
  } catch {
    return DEFAULT_DISPLAY;
  }
}

let current: ConsoleDisplay | null = null;
const listeners = new Set<() => void>();

function snapshot(): ConsoleDisplay {
  if (!current) current = read();
  return current;
}

export function setConsoleDisplay(next: ConsoleDisplay): void {
  current = sanitizeDisplay(next);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    /* session-only when storage is blocked */
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The CSS variables the Console root reads. */
export function displayStyle(display: ConsoleDisplay): Record<string, string> {
  return {
    "--cx-scale": String(UI_SCALE_VALUE[display.uiScale]),
    "--cx-safe": String(UNDERSCAN_VALUE[display.underscan]),
  };
}

export function useConsoleDisplay(): {
  display: ConsoleDisplay;
  setUiScale: (scale: UiScale) => void;
  setUnderscan: (underscan: Underscan) => void;
  style: Record<string, string>;
} {
  const display = useSyncExternalStore(subscribe, snapshot, () => DEFAULT_DISPLAY);
  return useMemo(
    () => ({
      display,
      setUiScale: (uiScale) => setConsoleDisplay({ ...snapshot(), uiScale }),
      setUnderscan: (underscan) => setConsoleDisplay({ ...snapshot(), underscan }),
      style: displayStyle(display),
    }),
    [display],
  );
}

/** Tests reset the module store between cases. */
export function resetConsoleDisplayStore(): void {
  current = null;
}

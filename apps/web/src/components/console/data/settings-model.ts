import type { InstallLocation, LocationKind } from "@/lib/types";

/* --------------------------------------------------------------------------
   Settings, as data.

   The decisions the Settings rows make without touching a store or the DOM:
   which section a URL names, how a stepper walks a list of presets, what a
   typed number becomes, and how the list of library folders changes. The rows
   only render these answers, so the rules are tested once, here.
   -------------------------------------------------------------------------- */

/** The sections, in the order the list shows them. Other screens link to these ids. */
export const SETTINGS_SECTION_IDS = [
  "general",
  "display",
  "audio",
  "controllers",
  "library",
  "home",
  "downloads",
  "system",
] as const;
export type SettingsSectionId = (typeof SETTINGS_SECTION_IDS)[number];

/** The section a URL segment names; an unknown or missing one opens the first. */
export function resolveSettingsSection(raw: string | null | undefined): SettingsSectionId {
  const wanted = (raw ?? "").trim().toLowerCase();
  // `controller` is the obvious typo of a link written by hand.
  const alias = wanted === "controller" ? "controllers" : wanted === "about" ? "system" : wanted;
  return (SETTINGS_SECTION_IDS as readonly string[]).includes(alias) ? (alias as SettingsSectionId) : SETTINGS_SECTION_IDS[0];
}

/* -------------------------------- steppers -------------------------------- */

/** Index of the preset closest to `current` (the lower one on a tie). */
export function nearestPresetIndex(values: readonly number[], current: number): number {
  let best = 0;
  let distance = Number.POSITIVE_INFINITY;
  for (let index = 0; index < values.length; index += 1) {
    const gap = Math.abs(values[index] - current);
    if (gap < distance) {
      best = index;
      distance = gap;
    }
  }
  return best;
}

/**
 * One step along a list of presets, without wrapping. A value typed by hand
 * that sits between two presets moves to the next preset in the direction of
 * the press, never past it.
 */
export function stepPreset(values: readonly number[], current: number, delta: -1 | 1): number {
  if (values.length === 0) return current;
  if (delta > 0) return values.find((value) => value > current) ?? values[values.length - 1];
  for (let index = values.length - 1; index >= 0; index -= 1) {
    if (values[index] < current) return values[index];
  }
  return values[0];
}

/** Which ends of a preset list the current value already touches. */
export function presetEnds(values: readonly number[], current: number): { canDecrease: boolean; canIncrease: boolean } {
  if (values.length === 0) return { canDecrease: false, canIncrease: false };
  return { canDecrease: current > values[0], canIncrease: current < values[values.length - 1] };
}

/** 0–1 position of a value between two bounds, for a stepper's meter. */
export function progressBetween(value: number, min: number, max: number): number {
  if (!(max > min)) return 0;
  return Math.min(1, Math.max(0, (value - min) / (max - min)));
}

/**
 * A whole number typed on the on-screen keyboard, clamped to its range.
 * `null` when the text is not a number: the row keeps its value and says so.
 */
export function parseWholeNumber(text: string | null | undefined, min: number, max: number): number | null {
  const cleaned = (text ?? "").trim().replace(",", ".");
  if (cleaned === "" || !/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  const value = Math.round(Number(cleaned));
  if (!Number.isFinite(value)) return null;
  return Math.min(max, Math.max(min, value));
}

/* -------------------------------- bandwidth ------------------------------- */

/** Speed caps offered by the stepper, in Mb/s. */
export const SPEED_LIMIT_PRESETS = [1, 2, 5, 10, 20, 30, 50, 75, 100, 150, 200, 300, 500, 1000] as const;
/** The cap a player gets when they switch the limit on for the first time. */
export const DEFAULT_SPEED_LIMIT_MBPS = 20;

/** A typed cap in Mb/s (one decimal kept). `null` when it is not a positive number. */
export function parseSpeedLimit(text: string | null | undefined): number | null {
  const cleaned = (text ?? "").trim().replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(cleaned)) return null;
  const value = Math.round(Number(cleaned) * 10) / 10;
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.min(10_000, value);
}

/** Whole or one-decimal Mb/s, without a trailing `.0`. */
export function roundMbps(value: number): number {
  return Math.round(value * 10) / 10;
}

/* --------------------------------- lists ---------------------------------- */

/** One secret per line or comma, trimmed, without blanks or duplicates. */
export function parseSecretList(text: string): string[] {
  const seen = new Set<string>();
  for (const entry of text.split(/[\n,]+/)) {
    const value = entry.trim();
    if (value) seen.add(value);
  }
  return [...seen];
}

/* -------------------------------- locations ------------------------------- */

function normalisePath(path: string): string {
  return path.trim().replace(/\\/g, "/").replace(/\/+$/, "");
}

/** The default location of a kind, or the first one when none is marked. */
export function defaultLocation(locations: readonly InstallLocation[], kind: LocationKind): InstallLocation | null {
  const ofKind = locations.filter((location) => location.kind === kind);
  return ofKind.find((location) => location.default) ?? ofKind[0] ?? null;
}

/** Marks one location as the default of its kind; the others of that kind lose it. */
export function withDefaultLocation(locations: readonly InstallLocation[], index: number): InstallLocation[] {
  const target = locations[index];
  if (!target) return [...locations];
  return locations.map((location, position) =>
    position === index
      ? { ...location, default: true }
      : location.kind === target.kind
        ? { ...location, default: false }
        : location,
  );
}

export type RemoveLocationResult =
  | { ok: true; locations: InstallLocation[] }
  | { ok: false; reason: "last-install" | "missing" };

/**
 * Removes a location. The last install folder stays (an install needs
 * somewhere to go), and a removed default hands the role to the next folder
 * of the same kind.
 */
export function withoutLocation(locations: readonly InstallLocation[], index: number): RemoveLocationResult {
  const target = locations[index];
  if (!target) return { ok: false, reason: "missing" };
  if (target.kind === "install" && locations.filter((location) => location.kind === "install").length <= 1) {
    return { ok: false, reason: "last-install" };
  }
  const rest = locations.filter((_, position) => position !== index);
  if (target.default) {
    const heir = rest.findIndex((location) => location.kind === target.kind);
    if (heir >= 0 && !rest.some((location) => location.kind === target.kind && location.default)) {
      rest[heir] = { ...rest[heir], default: true };
    }
  }
  return { ok: true, locations: rest };
}

export type AddLocationResult =
  | { ok: true; locations: InstallLocation[] }
  | { ok: false; reason: "empty" | "duplicate" };

/**
 * Appends a location. The first folder of a kind becomes its default; the
 * same folder is never listed twice for one kind.
 */
export function withLocation(
  locations: readonly InstallLocation[],
  input: { label: string; path: string; kind: LocationKind },
): AddLocationResult {
  const path = input.path.trim();
  const label = input.label.trim();
  if (!path || !label) return { ok: false, reason: "empty" };
  if (locations.some((location) => location.kind === input.kind && normalisePath(location.path) === normalisePath(path))) {
    return { ok: false, reason: "duplicate" };
  }
  return {
    ok: true,
    locations: [
      ...locations,
      { id: "", label, path, kind: input.kind, default: !locations.some((location) => location.kind === input.kind) },
    ],
  };
}

/** A label for a typed path: its last folder name. */
export function labelFromPath(path: string): string {
  const parts = normalisePath(path).split("/").filter(Boolean);
  return parts[parts.length - 1] ?? path.trim();
}

export interface StorageUsage {
  /** 0–1 of the volume that is used; `null` when the size is unknown. */
  used: number | null;
  /** `danger` under 5 % free, `warn` under 15 %. */
  tone: "ok" | "warn" | "danger";
}

export function storageUsage(freeBytes: number | null | undefined, totalBytes: number | null | undefined): StorageUsage {
  if (freeBytes === null || freeBytes === undefined || !totalBytes || totalBytes <= 0) return { used: null, tone: "ok" };
  const free = Math.min(1, Math.max(0, freeBytes / totalBytes));
  return { used: 1 - free, tone: free < 0.05 ? "danger" : free < 0.15 ? "warn" : "ok" };
}

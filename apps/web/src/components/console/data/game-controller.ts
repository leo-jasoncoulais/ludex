import { profileOptions } from "@/lib/console/controller";
import { presetProfile } from "@/lib/controller-profiles";
import { t } from "@/lib/i18n";
import type { ControllerProfile, ControllerProfileEntry, ControllerProfilesResponse } from "@/lib/types";

/* --------------------------------------------------------------------------
   Per-game controller profile.

   A game either follows the account profile or carries its own override. The
   picker offers the account profile and the built-in presets; choosing a
   preset writes an override, choosing the account profile deletes it. Tuning
   values move in fixed steps so a D-pad lands on round numbers.
   -------------------------------------------------------------------------- */

/** Value of the "follow the account" option. */
export const ACCOUNT_PROFILE = "account";
/** Value shown when the override matches no preset (tuned, or made on desktop). */
export const CUSTOM_PROFILE = "custom";

export interface GameProfileOption {
  value: string;
  label: string;
  detail?: string;
  /** The profile a press writes; `null` deletes the override. */
  profile: ControllerProfile | null;
}

export interface GameProfileChoice {
  value: string;
  options: GameProfileOption[];
  /** The override of this game, when it has one. */
  override: ControllerProfile | null;
  /** The profile the game really uses: the override, else the account's. */
  effective: ControllerProfile;
}

function sameTuning(left: ControllerProfile, right: ControllerProfile): boolean {
  return (
    left.name === right.name &&
    left.deadzone === right.deadzone &&
    left.sensitivity === right.sensitivity &&
    left.curve === right.curve &&
    left.triggerThreshold === right.triggerThreshold &&
    left.invertX === right.invertX &&
    left.invertY === right.invertY &&
    left.vibration === right.vibration
  );
}

export function gameProfileChoice(data: ControllerProfilesResponse | undefined, gameId: number): GameProfileChoice {
  const account = data?.global?.profile ?? presetProfile("xbox");
  const override = data?.games.find((entry) => entry.gameId === gameId)?.profile ?? null;
  const presets = profileOptions(data, account).filter((option) => option.kind === "preset");

  const options: GameProfileOption[] = [
    { value: ACCOUNT_PROFILE, label: t("Account profile"), detail: account.name, profile: null },
    ...presets.map((preset) => ({ value: preset.id, label: preset.label, detail: t("Preset"), profile: preset.profile })),
  ];

  let value = ACCOUNT_PROFILE;
  if (override) {
    const match = presets.find((preset) => sameTuning(preset.profile, override));
    if (match) value = match.id;
    else {
      value = CUSTOM_PROFILE;
      options.push({ value: CUSTOM_PROFILE, label: t("Custom"), detail: override.name, profile: override });
    }
  }
  return { value, options, override, effective: override ?? account };
}

/**
 * The cached profiles with this game's override written (an entry) or removed
 * (null). The page shows the answer of the save itself instead of waiting for
 * a second request, and the pad reads the same cache.
 */
export function withGameProfile(
  data: ControllerProfilesResponse | undefined,
  gameId: number,
  entry: ControllerProfileEntry | null,
): ControllerProfilesResponse | undefined {
  if (!data) return data;
  const others = data.games.filter((item) => item.gameId !== gameId);
  return { ...data, games: entry ? [...others, { ...entry, gameId }] : others };
}

export type TuningField = "deadzone" | "sensitivity" | "curve" | "triggerThreshold";

export interface TuningRange {
  min: number;
  max: number;
  step: number;
}

/** The desktop editor's ranges, in steps a D-pad can walk. */
export const TUNING_RANGES: Readonly<Record<TuningField, TuningRange>> = {
  deadzone: { min: 0, max: 0.9, step: 0.02 },
  sensitivity: { min: 0.2, max: 2.5, step: 0.1 },
  curve: { min: 0.5, max: 3, step: 0.1 },
  triggerThreshold: { min: 0, max: 0.95, step: 0.05 },
};

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** One step on a tuning value, clamped to its range and snapped to the grid. */
export function stepTuning(profile: ControllerProfile, field: TuningField, delta: -1 | 1): ControllerProfile {
  const range = TUNING_RANGES[field];
  const snapped = Math.round(profile[field] / range.step) * range.step;
  const next = round(Math.min(range.max, Math.max(range.min, snapped + delta * range.step)));
  return { ...profile, [field]: next };
}

/** 0–1 position of a tuning value in its range, for the row's meter. */
export function tuningProgress(profile: ControllerProfile, field: TuningField): number {
  const range = TUNING_RANGES[field];
  return Math.min(1, Math.max(0, (profile[field] - range.min) / (range.max - range.min)));
}

export function tuningAtEdge(profile: ControllerProfile, field: TuningField): { min: boolean; max: boolean } {
  const range = TUNING_RANGES[field];
  return { min: profile[field] <= range.min + 1e-9, max: profile[field] >= range.max - 1e-9 };
}

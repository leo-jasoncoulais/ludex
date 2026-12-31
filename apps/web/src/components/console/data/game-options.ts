import { advancedReason } from "@/components/game/settings-tiers-copy";
import { displayCapabilityBlock } from "@/lib/display-profile";
import { formatBytes } from "@/lib/format";
import { t } from "@/lib/i18n";
import type { Tier2SwitchId } from "@/lib/settings-tiers";
import type { CompatScan, CompatTool, DisplayProfile, GameExecutable, LaunchMode, LaunchOptions } from "@/lib/types";

/* --------------------------------------------------------------------------
   Game options, the rules.

   The desktop keeps these inside its launch panels; the Console needs the
   same answers for rows and pickers: why a switch is unavailable, what an
   environment line means, which programs can start the game.
   -------------------------------------------------------------------------- */

/* -------------------------------- switches -------------------------------- */

export interface SwitchContext {
  scan: Pick<CompatScan, "linux" | "gamescope" | "displayCapabilities"> | null | undefined;
  /** The game window (gamescope) switch is on. */
  wrapperOn: boolean;
  /** The overlay status could be read on this build. */
  overlayKnown: boolean;
}

/** Why a per-game switch cannot be changed here; `null` when it can. */
export function switchBlockedReason(id: Tier2SwitchId, { scan, wrapperOn, overlayKnown }: SwitchContext): string | null {
  const linux = Boolean(scan?.linux);
  const gamescope = scan?.gamescope ?? null;
  switch (id) {
    case "wrapper":
      return linux && gamescope ? null : advancedReason("noWrapper");
    case "frameLimit":
    case "hdr":
    case "adaptiveSync": {
      if (!linux) return t("This machine does not run games through a game window.");
      if (!gamescope) return advancedReason("noWrapper");
      if (!wrapperOn) return t("Turn on the game window first; this applies inside it.");
      if (id === "frameLimit") return null;
      const block = displayCapabilityBlock(id === "hdr" ? "hdr" : "vrr", gamescope, scan?.displayCapabilities);
      if (block === "output") return advancedReason(id === "hdr" ? "hdrOutput" : "vrrOutput");
      if (block === "unsupportedBuild") return advancedReason(id === "hdr" ? "hdrBuild" : "vrrBuild");
      return null;
    }
    case "overlay":
      return overlayKnown ? null : t("This desktop build cannot open the overlay.");
    case "audioDevice":
      return linux ? null : t("This machine does not use the Linux audio stack.");
  }
}

/* ------------------------------- frame limit ------------------------------ */

/** Caps a pad can walk through; 0 is "no cap". */
export const FRAME_LIMITS = [0, 30, 40, 45, 60, 72, 90, 120, 144, 165, 240] as const;

export function frameLimitLabel(refresh: number): string {
  return refresh > 0 ? t("{fps} fps", { fps: refresh }) : t("No limit");
}

/** The neighbouring cap; a hand-typed value snaps to the grid on the first step. */
export function stepFrameLimit(current: number, delta: -1 | 1): number {
  const at = FRAME_LIMITS.findIndex((value) => value >= current);
  const index = at < 0 ? FRAME_LIMITS.length - 1 : FRAME_LIMITS[at] === current ? at + delta : delta > 0 ? at : at - 1;
  return FRAME_LIMITS[Math.min(FRAME_LIMITS.length - 1, Math.max(0, index))] ?? 0;
}

/* -------------------------------- resolution ------------------------------ */

export const RESOLUTIONS: readonly (readonly [number, number])[] = [
  [1280, 720],
  [1280, 800],
  [1600, 900],
  [1920, 1080],
  [1920, 1200],
  [2560, 1440],
  [3440, 1440],
  [3840, 2160],
];

export function resolutionValue(display: Pick<DisplayProfile, "width" | "height">): string {
  return `${display.width}x${display.height}`;
}

export function resolutionOptions(display: Pick<DisplayProfile, "width" | "height">): { value: string; label: string }[] {
  const options = RESOLUTIONS.map(([width, height]) => ({ value: `${width}x${height}`, label: `${width} × ${height}` }));
  const current = resolutionValue(display);
  if (display.width > 0 && display.height > 0 && !options.some((option) => option.value === current)) {
    options.unshift({ value: current, label: `${display.width} × ${display.height}` });
  }
  return options;
}

export function parseResolution(value: string): { width: number; height: number } | null {
  const match = /^(\d+)x(\d+)$/.exec(value);
  if (!match) return null;
  return { width: Number(match[1]), height: Number(match[2]) };
}

/* ------------------------------- launch mode ------------------------------ */

export function launchModeLabel(mode: LaunchMode): string {
  switch (mode) {
    case "auto":
      return t("Automatic");
    case "native":
      return t("Native");
    case "proton":
      return t("Proton");
    case "umu":
      return t("UMU launcher");
  }
}

export function launchModeDetail(mode: LaunchMode): string {
  switch (mode) {
    case "auto":
      return t("Ludex picks the best way to start this game on this machine.");
    case "native":
      return t("Start the program directly, with no compatibility layer.");
    case "proton":
      return t("Run the Windows build through the selected Proton.");
    case "umu":
      return t("Run through UMU, which applies per-game fixes around Proton.");
  }
}

export const LAUNCH_MODES: readonly LaunchMode[] = ["auto", "native", "proton", "umu"];

/** Compatibility tools as picker rows; the empty id means "best available". */
export function compatToolOptions(tools: readonly CompatTool[], currentId: string): { value: string; label: string; detail?: string }[] {
  const options: { value: string; label: string; detail?: string }[] = [
    { value: "", label: t("Best available"), detail: t("The newest tool this machine has.") },
    ...tools.map((tool) => ({
      value: tool.id,
      label: tool.name,
      detail: [tool.kind.toUpperCase(), tool.version, tool.source].filter(Boolean).join(" · "),
    })),
  ];
  if (currentId && !options.some((option) => option.value === currentId)) {
    options.push({ value: currentId, label: currentId, detail: t("Not found on this machine") });
  }
  return options;
}

/* -------------------------------- environment ----------------------------- */

export interface EnvEntry {
  key: string;
  value: string;
}

/** Variables in a stable order, so the list never reshuffles under the ring. */
export function envEntries(env: Readonly<Record<string, string>>, hidden: readonly string[] = []): EnvEntry[] {
  return Object.entries(env)
    .filter(([key]) => !hidden.includes(key))
    .map(([key, value]) => ({ key, value }))
    .sort((left, right) => left.key.localeCompare(right.key));
}

const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export type EnvParse = { ok: true; entry: EnvEntry } | { ok: false; error: string };

/** One `NAME=value` line typed on the on-screen keyboard. */
export function parseEnvLine(line: string): EnvParse {
  const text = line.trim();
  const at = text.indexOf("=");
  if (at <= 0) return { ok: false, error: t("Write it as NAME=value.") };
  const key = text.slice(0, at).trim();
  if (!ENV_NAME.test(key)) return { ok: false, error: t("A variable name uses letters, digits and underscores, and does not start with a digit.") };
  return { ok: true, entry: { key, value: text.slice(at + 1).trim() } };
}

export function withEnv(options: LaunchOptions, key: string, value: string | null): LaunchOptions {
  const env = { ...options.env };
  if (value === null) delete env[key];
  else env[key] = value;
  return { ...options, env };
}

/* -------------------------------- executables ----------------------------- */

export interface ExecutableOption {
  value: string;
  label: string;
  detail: string;
}

/**
 * Programs that can start the game: launch candidates first (the recommended
 * one on top), then the rest. Installers and uninstallers never start a game.
 */
export function executableOptions(entries: readonly GameExecutable[], current: string | null | undefined): ExecutableOption[] {
  const rank = (entry: GameExecutable) => (entry.recommended ? 0 : entry.kind === "launch" ? 1 : 2);
  const options = entries
    .filter((entry) => entry.kind === "launch" || entry.kind === "other")
    .slice()
    .sort((left, right) => rank(left) - rank(right) || left.path.localeCompare(right.path))
    .map((entry) => ({
      value: entry.path,
      label: entry.name,
      detail: [entry.path !== entry.name ? entry.path : null, formatBytes(entry.sizeBytes), entry.recommended ? t("Recommended") : null]
        .filter(Boolean)
        .join(" · "),
    }));
  if (current && !options.some((option) => option.value === current)) {
    options.unshift({ value: current, label: baseName(current), detail: t("Current choice; not found in the install folder") });
  }
  return options;
}

export function baseName(path: string): string {
  const parts = path.replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts[parts.length - 1] || path;
}

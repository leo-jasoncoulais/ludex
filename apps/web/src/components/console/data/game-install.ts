import { formatBytes } from "@/lib/format";
import { isRollbackInstall } from "@/lib/game-versions";
import { t } from "@/lib/i18n";
import { peakEstimate, type PeakEstimate } from "@/lib/install-phase";
import {
  streamAvailability,
  transportForChoice,
  transportOverride,
  type DownloadTransport,
  type InstallTransportChoice,
  type StreamBlockReason,
} from "@/lib/install-transport";
import type { DownloadPolicy, GameDetail, GameVersion, InstalledGame, LocationStatus, StorageSuggestions } from "@/lib/types";
import type { StartInstallInput } from "@/state/downloads";

/* --------------------------------------------------------------------------
   Install sheet rules.

   The same decisions the desktop install dialog makes, as pure functions: the
   list of install locations (with the detected drive a first-run player has
   not confirmed yet), the default, the peak disk estimate, why an install is
   blocked, and the exact `startInstall` payload.
   -------------------------------------------------------------------------- */

/** Keep in sync with `locations::FREE_SPACE_RESERVE_BYTES`. */
export const FREE_SPACE_RESERVE = 256 * 1024 * 1024;

/** Sentinel id for the detected drive row; never persisted. */
export const SUGGESTED_LOCATION_ID = "suggested-root";

/** The detected drive, as a location row, when the player never chose a root. */
export function suggestedLocation(
  detected: StorageSuggestions | null | undefined,
  installLocations: readonly LocationStatus[],
): LocationStatus | null {
  if (!detected?.needsChoice || !detected.recommendedPath) return null;
  if (installLocations.some((location) => location.path === detected.recommendedPath)) return null;
  const match = detected.suggestions.find((item) => item.path === detected.recommendedPath);
  if (!match) return null;
  return {
    id: SUGGESTED_LOCATION_ID,
    label: t("{label} (recommended)", { label: match.label }),
    path: match.path,
    kind: "install",
    default: false,
    exists: match.exists,
    writable: match.writable,
    freeBytes: match.freeBytes,
    totalBytes: match.totalBytes,
    note: match.note,
  };
}

export interface InstallLocations {
  install: LocationStatus[];
  download: LocationStatus[];
  /** Preselected install location id; empty when the device has none saved. */
  defaultInstallId: string;
}

export function installLocations(
  locations: readonly LocationStatus[] | null | undefined,
  detected?: StorageSuggestions | null,
): InstallLocations {
  const saved = (locations ?? []).filter((location) => location.kind === "install");
  const download = (locations ?? []).filter((location) => location.kind === "download" || location.kind === "temp");
  const suggested = suggestedLocation(detected, saved);
  const install = suggested ? [suggested, ...saved] : saved;
  const defaultInstallId = suggested?.id ?? saved.find((location) => location.default)?.id ?? saved[0]?.id ?? "";
  return { install, download, defaultInstallId };
}

/** One line for a location row: "128 GiB free" or the probe's own note. */
export function locationDetail(location: LocationStatus): string {
  const parts = [location.path];
  if (location.offline) parts.push(location.offline);
  else if (!location.writable) parts.push(t("Not writable"));
  return parts.join(" · ");
}

export function locationFree(location: LocationStatus | null | undefined): string {
  if (!location) return "—";
  if (location.freeBytes != null) return t("{free} free", { free: formatBytes(location.freeBytes) });
  return location.note ?? "—";
}

/* --------------------------------- transport ------------------------------ */

export interface TransportPlan {
  /** The choice in effect: a refused stream falls back to Automatic. */
  choice: InstallTransportChoice;
  transport: DownloadTransport;
  streamAvailable: boolean;
  streamReason: string | null;
}

export function streamReasonText(reason: StreamBlockReason | null, format: string | null): string | null {
  switch (reason) {
    case "disabled-in-settings":
      return t("Stream installs are turned off in Settings → Downloads.");
    case "server-unsupported":
      return t("The server cannot stream this archive.");
    case "not-zip":
      return t("Only ZIP archives can stream. This one is {format}.", { format: format ?? "" });
    case "unknown-format":
      return t("This version has no format details, so streaming cannot be chosen.");
    default:
      return null;
  }
}

export function transportPlan(
  version: Pick<GameVersion, "archiveFormat" | "streamSupported">,
  choice: InstallTransportChoice,
  settings?: { downloadPolicy?: DownloadPolicy; streamInstall?: boolean } | null,
): TransportPlan {
  const streamInstall = settings?.streamInstall ?? true;
  const stream = streamAvailability(version, streamInstall);
  const effective: InstallTransportChoice = choice === "stream" && !stream.available ? "automatic" : choice;
  return {
    choice: effective,
    transport: transportForChoice(effective, version, settings?.downloadPolicy ?? "automatic", streamInstall),
    streamAvailable: stream.available,
    streamReason: streamReasonText(stream.reason, stream.format),
  };
}

export function transportLabel(transport: DownloadTransport | InstallTransportChoice): string {
  switch (transport) {
    case "files":
      return t("Files");
    case "stream":
      return t("Stream");
    case "archive":
      return t("Download archive");
    default:
      return t("Automatic");
  }
}

/* ---------------------------------- space --------------------------------- */

export interface SpacePlan {
  estimate: PeakEstimate;
  /** Peak bytes the install volume must hold. */
  requiredBytes: number;
  /** Free bytes on the install volume; `null` when the probe has no answer. */
  freeBytes: number | null;
  /** The archive lands next to the install. */
  archiveOnInstallVolume: boolean;
  /** Why Install is refused, or `null` when it may start. */
  blockedReason: string | null;
}

export interface SpacePlanInput {
  version: Pick<GameVersion, "size">;
  install: LocationStatus | null;
  download: LocationStatus | null;
  transport: DownloadTransport;
  /** `downloadStaging === "installVolume"` in the desktop settings. */
  stagingOnInstall?: boolean;
}

/** Mirrors the desktop dialog: same estimate, same order of refusals. */
export function spacePlan({ version, install, download, transport, stagingOnInstall = false }: SpacePlanInput): SpacePlan {
  const sameVolume = !download || !install || download.path === install.path;
  const archiveOnInstallVolume = sameVolume || stagingOnInstall;
  const estimate = peakEstimate(version.size, archiveOnInstallVolume);
  const requiredBytes = estimate.peakBytes;
  // A stream or the server's files never write an archive to the download
  // folder, so its free space must not block that choice.
  const needsDownloadVolume = transport !== "stream" && transport !== "files";

  let blockedReason: string | null = null;
  if (install?.freeBytes != null && install.freeBytes < requiredBytes) {
    blockedReason = t("Not enough free space on {label}: {free} available, about {needed} needed.", {
      label: install.label,
      free: formatBytes(install.freeBytes),
      needed: formatBytes(requiredBytes),
    });
  } else if (
    download?.freeBytes != null &&
    needsDownloadVolume &&
    !archiveOnInstallVolume &&
    download.freeBytes < version.size + FREE_SPACE_RESERVE
  ) {
    blockedReason = t("The download location {label} is too small for this archive.", { label: download.label });
  } else if (install && !install.writable) {
    blockedReason = t("The install location is not writable.");
  }

  return { estimate, requiredBytes, freeBytes: install?.freeBytes ?? null, archiveOnInstallVolume, blockedReason };
}

/** 0–1 share of the free space the install takes; `null` when free is unknown. */
export function spaceShare(plan: Pick<SpacePlan, "requiredBytes" | "freeBytes">): number | null {
  if (plan.freeBytes == null || plan.freeBytes <= 0) return plan.freeBytes === 0 ? 1 : null;
  return Math.min(1, plan.requiredBytes / plan.freeBytes);
}

/* --------------------------------- versions ------------------------------- */

/** Versions an install can start from: rows whose archive is really there. */
export function installableVersions(game: Pick<GameDetail, "versions">): GameVersion[] {
  return game.versions.filter((version) => !version.missing && !version.rootUnavailable);
}

export function isRollback(
  version: Pick<GameVersion, "id">,
  installed: Pick<InstalledGame, "versionId"> | null | undefined,
  versions: readonly GameVersion[],
): boolean {
  return installed ? isRollbackInstall(version.id, installed.versionId, [...versions]) : false;
}

/* ---------------------------------- start --------------------------------- */

export interface InstallRequest {
  game: Pick<GameDetail, "id" | "title" | "launch">;
  version: Pick<GameVersion, "id" | "version" | "size">;
  installLocationId: string;
  /** Path of the detected drive when `installLocationId` is the sentinel. */
  suggestedPath?: string | null;
  downloadLocationId: string;
  choice: InstallTransportChoice;
}

/** The `startInstall` payload, exactly as the desktop dialog builds it. */
export function installRequest({ game, version, installLocationId, suggestedPath, downloadLocationId, choice }: InstallRequest): StartInstallInput {
  const suggested = installLocationId === SUGGESTED_LOCATION_ID;
  return {
    gameId: game.id,
    versionId: version.id,
    title: game.title,
    version: version.version,
    executable: game.launch.executable,
    // The recommended drive is not a saved location yet: pass its path.
    installDir: suggested ? (suggestedPath ?? undefined) : undefined,
    locationId: installLocationId && !suggested ? installLocationId : undefined,
    downloadLocationId: downloadLocationId || undefined,
    expectedBytes: version.size,
    // `undefined` follows the download policy, `true` forces a stream and
    // `false` forces the archive.
    stream: transportOverride(choice),
  };
}

import { formatBytes, formatDate, formatMinutes, formatRating, formatRelative, formatSeconds, formatYear } from "@/lib/format";
import { versionLabel } from "@/lib/game-versions";
import { t, tn } from "@/lib/i18n";
import type { GameDetail, GameSummary, GameVersion, GameVideo, InstalledGame, InstallJob } from "@/lib/types";

/* --------------------------------------------------------------------------
   Game page, the read side.

   Everything the page shows that can be decided without React lives here: the
   sections a game has, the one meta line under the title, the state tags, the
   fact rows and the version list. The screen only draws these.
   -------------------------------------------------------------------------- */

export type GameTabId = "overview" | "saves" | "options" | "controller" | "properties";

/** Sections in bumper order. A ROM has no launch options of its own. */
export function gameTabs(kind: GameSummary["kind"]): GameTabId[] {
  return kind === "rom"
    ? ["overview", "saves", "controller", "properties"]
    : ["overview", "saves", "options", "controller", "properties"];
}

export function gameTabLabel(id: GameTabId): string {
  switch (id) {
    case "overview":
      return t("Overview");
    case "saves":
      return t("Saves");
    case "options":
      return t("Options");
    case "controller":
      return t("Controller");
    case "properties":
      return t("Properties");
  }
}

/** The neighbour of `current`; the strip stops at both ends, like the Console's own tabs. */
export function stepGameTab(tabs: readonly GameTabId[], current: GameTabId, delta: -1 | 1): GameTabId {
  if (tabs.length === 0) return current;
  const at = Math.max(0, tabs.indexOf(current));
  return tabs[Math.min(tabs.length - 1, Math.max(0, at + delta))] ?? current;
}

/* --------------------------------- meta ----------------------------------- */

export interface GameMetaInput {
  game: Pick<GameDetail, "releaseDate" | "genres" | "developers" | "publishers" | "totalSize" | "minutesPlayed" | "lastPlayedAt" | "rating">;
  installed?: Pick<InstalledGame, "sizeBytes"> | null;
  /** Desktop playtime in seconds; wins over the server's minutes when present. */
  playtimeSeconds?: number | null;
}

/**
 * Facts under the title, most identifying first: year, genres, who made it,
 * how big it is, then what the player did with it.
 */
export function gameMetaItems({ game, installed, playtimeSeconds }: GameMetaInput): string[] {
  const year = formatYear(game.releaseDate);
  const developer = game.developers[0] ?? null;
  const publisher = game.publishers[0] ?? null;
  const studio = developer && publisher && publisher !== developer ? `${developer} / ${publisher}` : (developer ?? publisher);
  const size = installed?.sizeBytes ? installed.sizeBytes : game.totalSize;
  const played = formatSeconds(playtimeSeconds) ?? formatMinutes(game.minutesPlayed);
  const rating = formatRating(game.rating);
  const items: (string | null)[] = [
    year === "—" ? null : year,
    game.genres.slice(0, 2).join(", ") || null,
    studio,
    size > 0 ? formatBytes(size) : null,
    played ? t("{time} played", { time: played }) : null,
    game.lastPlayedAt ? t("Last played {when}", { when: formatRelative(game.lastPlayedAt) }) : null,
    rating ? t("{rating} / 100", { rating }) : null,
  ];
  return items.filter((item): item is string => Boolean(item));
}

/* ---------------------------------- tags ---------------------------------- */

export type GameTagId = "running" | "installing" | "installed" | "notInstalled" | "update" | "favourite" | "earlyAccess" | "rom" | "offline" | "missing";

export interface GameTag {
  id: GameTagId;
  label: string;
  tone: "default" | "signal" | "ok" | "danger" | "warn";
}

export interface GameTagInput {
  installed: boolean;
  running: boolean;
  update: boolean;
  /** Label of the newer version, when the server names it. */
  updateLabel?: string | null;
  job?: Pick<InstallJob, "phase"> | null;
  /** 0–100 while a job owns the game. */
  percent?: number | null;
  /** Translated phase of the job ("Downloading"). */
  phaseLabel?: string | null;
  bookmarked: boolean;
  earlyAccess: boolean;
  kind?: GameSummary["kind"];
  offline: boolean;
  /** No archive is downloadable and nothing is installed here. */
  archiveMissing: boolean;
}

/** State tags, loudest first. A running game is never also "Installed". */
export function gameStateTags(input: GameTagInput): GameTag[] {
  const tags: GameTag[] = [];
  if (input.running) tags.push({ id: "running", label: t("Running"), tone: "signal" });
  if (input.job && input.job.phase !== "done") {
    const phase = input.phaseLabel ?? t("Installing");
    // A job that has not moved a byte yet has no percent worth showing.
    const moving = input.job.phase !== "queued" && input.job.phase !== "waitingForSpace" && input.job.phase !== "finalizing";
    const percent = moving && input.percent !== null && input.percent !== undefined ? ` ${Math.floor(input.percent)}%` : "";
    tags.push({ id: "installing", label: `${phase}${percent}`, tone: input.job.phase === "paused" ? "default" : "signal" });
  }
  if (!input.running) {
    if (input.installed) tags.push({ id: "installed", label: t("Installed"), tone: "ok" });
    else if (!input.job) tags.push({ id: "notInstalled", label: t("Not installed"), tone: "default" });
  }
  if (input.update) {
    tags.push({
      id: "update",
      label: input.updateLabel ? t("Update to {version}", { version: `v${input.updateLabel}` }) : t("Update available"),
      tone: "warn",
    });
  }
  if (input.archiveMissing && !input.installed) tags.push({ id: "missing", label: t("Archive missing"), tone: "danger" });
  if (input.offline) tags.push({ id: "offline", label: t("Offline"), tone: "warn" });
  if (input.bookmarked) tags.push({ id: "favourite", label: t("Favourite"), tone: "default" });
  if (input.earlyAccess) tags.push({ id: "earlyAccess", label: t("Early access"), tone: "default" });
  if (input.kind === "rom") tags.push({ id: "rom", label: t("ROM"), tone: "default" });
  return tags;
}

/* ---------------------------------- facts --------------------------------- */

export interface Fact {
  id: string;
  label: string;
  value: string;
}

function playersLabel(maxPlayers: number | null): string | null {
  if (!maxPlayers || maxPlayers < 1) return null;
  if (maxPlayers === 1) return t("Single-player");
  return tn(maxPlayers, "1 player", "Up to {count} players");
}

/** The "Details" rows of the overview. Unknown facts are left out, not dashed. */
export function gameFacts(game: GameDetail): Fact[] {
  const facts: (Fact | null)[] = [
    game.developers.length ? { id: "developer", label: t("Developer"), value: game.developers.join(", ") } : null,
    game.publishers.length ? { id: "publisher", label: t("Publisher"), value: game.publishers.join(", ") } : null,
    game.releaseDate ? { id: "released", label: t("Released"), value: formatDate(game.releaseDate) } : null,
    game.genres.length ? { id: "genres", label: t("Genres"), value: game.genres.join(", ") } : null,
    playersLabel(game.maxPlayers) ? { id: "players", label: t("Players"), value: playersLabel(game.maxPlayers) ?? "" } : null,
    game.platform ? { id: "platform", label: t("Platform"), value: game.platform.toUpperCase() } : null,
    { id: "age", label: t("Age rating"), value: game.ageRating ? `${game.ageRating}+` : t("Not rated") },
    formatRating(game.rating) ? { id: "rating", label: t("Rating"), value: t("{rating} / 100", { rating: formatRating(game.rating) ?? "" }) } : null,
    game.tags.length ? { id: "tags", label: t("Tags"), value: game.tags.join(", ") } : null,
  ];
  return facts.filter((fact): fact is Fact => fact !== null);
}

/** Where an install came from, in the words the desktop uses. */
export function installSourceLabel(source: InstalledGame["source"]): string {
  switch (source) {
    case undefined:
    case "ludex":
      return t("Ludex");
    case "adopted":
      return t("Adopted");
    case "recomp":
      return t("Built here");
    default:
      return source.charAt(0).toUpperCase() + source.slice(1);
  }
}

/** The "Properties" rows of an install on this device. */
export function installFacts(installed: InstalledGame): Fact[] {
  return [
    { id: "version", label: t("Version"), value: installed.version ? `v${installed.version}` : "—" },
    { id: "size", label: t("Size on disk"), value: formatBytes(installed.sizeBytes) },
    { id: "source", label: t("Source"), value: installSourceLabel(installed.source) },
    { id: "installed", label: t("Installed on"), value: formatDate(installed.installedAt) },
    { id: "launched", label: t("Last launched"), value: installed.lastLaunchedAt ? formatRelative(installed.lastLaunchedAt) : t("Never") },
    { id: "path", label: t("Location"), value: installed.installPath },
  ];
}

/* ------------------------------- description ------------------------------ */

/** Above this the overview shows an excerpt and A opens the reader. */
export const DESCRIPTION_EXCERPT_CHARS = 420;

/** Plain paragraphs: providers send HTML line breaks, tags and blank runs. */
export function descriptionParagraphs(text: string | null | undefined): string[] {
  if (!text) return [];
  return text
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .split(/\n\s*\n|\r\n\s*\r\n/)
    .map((paragraph) => paragraph.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

export function isLongDescription(paragraphs: readonly string[]): boolean {
  return paragraphs.length > 2 || paragraphs.join(" ").length > DESCRIPTION_EXCERPT_CHARS;
}

/* ---------------------------------- media --------------------------------- */

export type MediaItem =
  | { kind: "shot"; key: string; url: string; index: number }
  | { kind: "video"; key: string; url: string; title: string; poster: string | null };

/** A video the Console can play itself: a file the server streams, not an embed. */
function isPlayableVideo(video: GameVideo): boolean {
  if (video.provider === "file") return true;
  if (video.provider === "youtube" || video.videoId) return false;
  return /\.(?:mp4|webm|m4v|mov)(?:[?#].*)?$/i.test(video.url);
}

/** Videos first, then screenshots, as the desktop gallery orders them. */
export function gameMedia(game: Pick<GameDetail, "screenshots" | "videos" | "title">): MediaItem[] {
  const videos = game.videos
    .filter(isPlayableVideo)
    .map<MediaItem>((video, index) => ({
      kind: "video",
      key: `video:${index}:${video.url}`,
      url: video.url,
      title: video.title || game.title,
      poster: video.thumbnailUrl,
    }));
  const shots = game.screenshots.map<MediaItem>((url, index) => ({ kind: "shot", key: `shot:${index}:${url}`, url, index }));
  return [...videos, ...shots];
}

/** Left/right in the full-screen viewer; it stops at both ends. */
export function stepMedia(index: number, delta: -1 | 1, total: number): number {
  if (total <= 0) return 0;
  return Math.min(total - 1, Math.max(0, index + delta));
}

/* --------------------------------- versions ------------------------------- */

export interface VersionRow {
  id: number;
  label: string;
  /** "12.4 GiB · 3 Mar 2024". */
  detail: string;
  /** "Installed", "Default" or both. */
  marks: string[];
  installed: boolean;
  isDefault: boolean;
  available: boolean;
  version: GameVersion;
}

export function versionRows(
  game: Pick<GameDetail, "versions" | "missingVersions" | "defaultVersionId">,
  installed?: Pick<InstalledGame, "versionId"> | null,
): VersionRow[] {
  const row = (version: GameVersion, available: boolean): VersionRow => {
    const isInstalled = installed?.versionId === version.id;
    const isDefault = game.defaultVersionId === version.id;
    const marks: string[] = [];
    if (isInstalled) marks.push(t("Installed"));
    if (isDefault) marks.push(t("Default"));
    if (!available) marks.push(t("Archive missing"));
    const detail = [formatBytes(version.size), version.releaseDate ? formatDate(version.releaseDate) : null, version.archiveFormat ? version.archiveFormat.toUpperCase() : null]
      .filter(Boolean)
      .join(" · ");
    return { id: version.id, label: versionLabel(version), detail, marks, installed: isInstalled, isDefault, available, version };
  };
  return [
    ...game.versions.map((version) => row(version, !version.missing && !version.rootUnavailable)),
    ...(game.missingVersions ?? []).filter((missing) => !game.versions.some((version) => version.id === missing.id)).map((version) => row(version, false)),
  ];
}

/** The version an install starts from: the pin, else the first available row. */
export function defaultVersion(game: Pick<GameDetail, "versions" | "defaultVersionId">, chosenId?: number | null): GameVersion | null {
  return (
    game.versions.find((version) => version.id === chosenId) ??
    game.versions.find((version) => version.id === game.defaultVersionId) ??
    game.versions[0] ??
    null
  );
}

/* --------------------------------- offline -------------------------------- */

/**
 * A page for a game whose details cannot be fetched: an installed game must
 * still offer Play with the server gone. Built from the install row, and from
 * the library row when the cache still holds it.
 */
export function offlineGameDetail(installed: InstalledGame, summary?: GameSummary | null): GameDetail {
  return {
    id: installed.gameId,
    title: summary?.title ?? installed.title,
    sortTitle: summary?.sortTitle ?? installed.title,
    releaseDate: summary?.releaseDate ?? null,
    coverUrl: summary?.coverUrl ?? null,
    backgroundUrl: summary?.backgroundUrl ?? null,
    rating: summary?.rating ?? null,
    genres: summary?.genres ?? [],
    earlyAccess: summary?.earlyAccess ?? false,
    versionCount: summary?.versionCount ?? 0,
    totalSize: summary?.totalSize ?? installed.sizeBytes,
    state: summary?.state ?? "unplayed",
    minutesPlayed: summary?.minutesPlayed ?? 0,
    bookmarked: summary?.bookmarked ?? false,
    lastPlayedAt: summary?.lastPlayedAt ?? installed.lastLaunchedAt,
    maxPlayers: summary?.maxPlayers ?? null,
    kind: summary?.kind,
    platform: summary?.platform ?? null,
    description: null,
    screenshots: [],
    trailers: [],
    videos: [],
    developers: [],
    publishers: [],
    tags: [],
    ageRating: null,
    provider: null,
    altTitles: [],
    versions: [],
    defaultVersionId: null,
    launch: {
      executable: installed.executable,
      parameters: null,
      installerExecutable: null,
      installerParameters: null,
      uninstallerExecutable: null,
      uninstallerParameters: null,
    },
  };
}

/** Find one game in whatever library answers the query cache still holds. */
export function findCachedSummary(entries: readonly unknown[], gameId: number): GameSummary | null {
  const scan = (value: unknown): GameSummary | null => {
    if (!value || typeof value !== "object") return null;
    const record = value as { items?: unknown; pages?: unknown };
    if (Array.isArray(record.items)) {
      const hit = record.items.find((item): item is GameSummary => Boolean(item) && typeof item === "object" && (item as GameSummary).id === gameId);
      if (hit) return hit;
    }
    if (Array.isArray(record.pages)) {
      for (const page of record.pages) {
        const hit = scan(page);
        if (hit) return hit;
      }
    }
    return null;
  };
  for (const entry of entries) {
    const hit = scan(entry);
    if (hit) return hit;
  }
  return null;
}

/* -------------------------------- favourite ------------------------------- */

/**
 * One cached library answer with a game's favourite flag flipped. The library
 * is cached in two shapes under the same root, a plain list and the pages of
 * an infinite query; anything else is returned untouched.
 */
export function withBookmark<T>(data: T, gameId: number, bookmarked: boolean): T {
  if (!data || typeof data !== "object") return data;
  const record = data as { items?: unknown; pages?: unknown };
  if (Array.isArray(record.items)) {
    const items = record.items as GameSummary[];
    if (!items.some((game) => game?.id === gameId && game.bookmarked !== bookmarked)) return data;
    return { ...data, items: items.map((game) => (game?.id === gameId ? { ...game, bookmarked } : game)) };
  }
  if (Array.isArray(record.pages)) {
    const pages = record.pages.map((page) => withBookmark(page, gameId, bookmarked));
    return pages.some((page, index) => page !== (record.pages as unknown[])[index]) ? { ...data, pages } : data;
  }
  return data;
}

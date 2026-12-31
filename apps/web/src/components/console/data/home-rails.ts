import type { GameSummary, InstalledGame } from "@/lib/types";

/* --------------------------------------------------------------------------
   What Home shows, as data.

   Home is the shortest path back into a game, so the order is fixed: what you
   were playing, what is ready to play, what you marked, what needs an update,
   then the rest of the library. A rail with nothing in it is not drawn.
   -------------------------------------------------------------------------- */

export type HomeRailId = "continue" | "installed" | "favourites" | "updates" | "library";

/** The art and facts a tile and the hero need; installs unknown to the server still get a tile. */
export type HomeGame = Pick<GameSummary, "id" | "title" | "coverUrl" | "backgroundUrl"> &
  Partial<Pick<GameSummary, "genres" | "releaseDate" | "minutesPlayed" | "totalSize" | "bookmarked" | "lastPlayedAt">>;

export interface HomeEntry {
  game: HomeGame;
  installed: boolean;
  update: boolean;
}

export interface HomeRail {
  id: HomeRailId;
  entries: HomeEntry[];
  /** Entries the rail left out; a "See all" tile leads to them. */
  more: number;
}

export interface HomeRailsInput {
  library: readonly GameSummary[];
  installed: readonly InstalledGame[];
  recent: readonly InstalledGame[];
  updates: ReadonlySet<number>;
  /** Most tiles one rail draws. */
  limit?: number;
}

export const HOME_RAIL_LIMIT = 18;

function time(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function buildHomeRails({ library, installed, recent, updates, limit = HOME_RAIL_LIMIT }: HomeRailsInput): HomeRail[] {
  const byId = new Map(library.map((game) => [game.id, game]));
  const installedIds = new Set(installed.map((game) => game.gameId));
  const entryFor = (game: HomeGame): HomeEntry => ({
    game,
    installed: installedIds.has(game.id),
    update: updates.has(game.id),
  });
  const fromInstall = (install: InstalledGame): HomeGame =>
    byId.get(install.gameId) ?? { id: install.gameId, title: install.title, coverUrl: null, backgroundUrl: null };

  const rail = (id: HomeRailId, games: HomeGame[]): HomeRail => ({
    id,
    entries: games.slice(0, limit).map(entryFor),
    more: Math.max(0, games.length - limit),
  });

  // Recently launched first; an install never launched is not "continue".
  const seen = new Set<number>();
  const continued: HomeGame[] = [];
  for (const install of [...recent].sort((a, b) => time(b.lastLaunchedAt) - time(a.lastLaunchedAt))) {
    if (!installedIds.has(install.gameId) || seen.has(install.gameId)) continue;
    if (!install.lastLaunchedAt) continue;
    seen.add(install.gameId);
    continued.push(fromInstall(install));
  }

  const ready = [...installed]
    .sort((a, b) => time(b.installedAt) - time(a.installedAt) || a.title.localeCompare(b.title))
    .map(fromInstall);
  const favourites = library.filter((game) => game.bookmarked);
  const updatable = installed.filter((install) => updates.has(install.gameId)).map(fromInstall);
  const rest = library.filter((game) => !installedIds.has(game.id));

  return [
    rail("continue", continued),
    rail("installed", ready),
    rail("favourites", favourites),
    rail("updates", updatable),
    rail("library", rest),
  ].filter((item) => item.entries.length > 0);
}

/** The entry Home opens on: the game most recently played, else the first tile. */
export function homeLead(rails: readonly HomeRail[]): { rail: HomeRailId; entry: HomeEntry } | null {
  const first = rails[0];
  const entry = first?.entries[0];
  return first && entry ? { rail: first.id, entry } : null;
}

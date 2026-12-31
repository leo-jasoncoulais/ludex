import type { GameSummary } from "@/lib/types";

/* --------------------------------------------------------------------------
   What the Library grid shows, as data.

   A view is three choices: which games (status), which genre, in what order.
   The server hands the library over in title order, page by page; the default
   view draws those pages as they come. Any other view is cut on this machine
   (installs and updates are local facts the server does not know), so it needs
   every page first.
   -------------------------------------------------------------------------- */

export const LIBRARY_STATUSES = ["all", "installed", "notInstalled", "favourites", "updates"] as const;
export type LibraryStatus = (typeof LIBRARY_STATUSES)[number];

export const LIBRARY_SORTS = ["title", "recent", "played", "released", "size", "rating"] as const;
export type LibrarySort = (typeof LIBRARY_SORTS)[number];

export interface LibraryView {
  status: LibraryStatus;
  /** `null` is every genre. */
  genre: string | null;
  sort: LibrarySort;
}

export const DEFAULT_LIBRARY_VIEW: LibraryView = { status: "all", genre: null, sort: "title" };

export const LIBRARY_VIEW_STORAGE_KEY = "ludex.console.libraryView";

/** Facts about this machine the server does not have. */
export interface LibraryLocalState {
  installed: ReadonlySet<number>;
  updates: ReadonlySet<number>;
}

export function isDefaultView(view: LibraryView): boolean {
  return view.status === "all" && view.genre === null && view.sort === "title";
}

/** A filter narrows the list; a sort alone does not. "Clear filters" resets only these. */
export function hasFilters(view: LibraryView): boolean {
  return view.status !== "all" || view.genre !== null;
}

/** Every view but the default is computed here, so it needs the whole library. */
export function viewNeedsFullLibrary(view: LibraryView): boolean {
  return !isDefaultView(view);
}

/** Read a stored view. Anything unknown falls back to the default for that field. */
export function parseLibraryView(raw: string | null | undefined): LibraryView {
  if (!raw) return DEFAULT_LIBRARY_VIEW;
  try {
    const value = JSON.parse(raw) as Partial<Record<keyof LibraryView, unknown>> | null;
    if (!value || typeof value !== "object") return DEFAULT_LIBRARY_VIEW;
    const status = (LIBRARY_STATUSES as readonly unknown[]).includes(value.status)
      ? (value.status as LibraryStatus)
      : DEFAULT_LIBRARY_VIEW.status;
    const sort = (LIBRARY_SORTS as readonly unknown[]).includes(value.sort)
      ? (value.sort as LibrarySort)
      : DEFAULT_LIBRARY_VIEW.sort;
    const genre = typeof value.genre === "string" && value.genre.trim() ? value.genre : null;
    return { status, genre, sort };
  } catch {
    return DEFAULT_LIBRARY_VIEW;
  }
}

export function serializeLibraryView(view: LibraryView): string {
  return JSON.stringify({ status: view.status, genre: view.genre, sort: view.sort });
}

/** Genres of the loaded games with how many games carry each, A–Z. */
export function libraryGenres(games: readonly Pick<GameSummary, "genres">[]): { genre: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const game of games) {
    for (const genre of game.genres ?? []) {
      if (!genre) continue;
      counts.set(genre, (counts.get(genre) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([genre, count]) => ({ genre, count }))
    .sort((a, b) => a.genre.localeCompare(b.genre));
}

function matchesStatus(game: GameSummary, status: LibraryStatus, local: LibraryLocalState): boolean {
  switch (status) {
    case "all":
      return true;
    case "installed":
      return local.installed.has(game.id);
    case "notInstalled":
      return !local.installed.has(game.id);
    case "favourites":
      return game.bookmarked;
    case "updates":
      return local.updates.has(game.id);
  }
}

/** How many loaded games each status would show (the genre filter applies). */
export function statusCounts(
  games: readonly GameSummary[],
  genre: string | null,
  local: LibraryLocalState,
): Record<LibraryStatus, number> {
  const counts: Record<LibraryStatus, number> = { all: 0, installed: 0, notInstalled: 0, favourites: 0, updates: 0 };
  for (const game of games) {
    if (genre !== null && !game.genres?.includes(genre)) continue;
    for (const status of LIBRARY_STATUSES) if (matchesStatus(game, status, local)) counts[status] += 1;
  }
  return counts;
}

function time(value: string | null | undefined): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** The number a sort ranks by, bigger first. `title` keeps the server order. */
function sortValue(game: GameSummary, sort: Exclude<LibrarySort, "title">): number {
  switch (sort) {
    case "recent":
      return time(game.lastPlayedAt);
    case "played":
      return game.minutesPlayed ?? 0;
    case "released":
      return time(game.releaseDate);
    case "size":
      return game.totalSize ?? 0;
    case "rating":
      return game.rating ?? -1;
  }
}

/**
 * The games a view shows, in order. The input order is the server's title
 * order and is the tie-break of every other sort, so the grid never shuffles
 * games that share a value (all the never-played ones, for instance).
 */
export function applyLibraryView(
  games: readonly GameSummary[],
  view: LibraryView,
  local: LibraryLocalState,
): GameSummary[] {
  const shown = games.filter(
    (game) =>
      matchesStatus(game, view.status, local) && (view.genre === null || Boolean(game.genres?.includes(view.genre))),
  );
  if (view.sort === "title") return shown;
  const sort = view.sort;
  return shown
    .map((game, order) => ({ game, order, value: sortValue(game, sort) }))
    .sort((a, b) => b.value - a.value || a.order - b.order)
    .map((entry) => entry.game);
}

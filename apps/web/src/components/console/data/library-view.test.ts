import { describe, expect, it } from "vitest";
import type { GameSummary } from "@/lib/types";
import {
  DEFAULT_LIBRARY_VIEW,
  applyLibraryView,
  hasFilters,
  isDefaultView,
  libraryGenres,
  parseLibraryView,
  serializeLibraryView,
  statusCounts,
  viewNeedsFullLibrary,
  type LibraryView,
} from "./library-view";

function game(id: number, over: Partial<GameSummary> = {}): GameSummary {
  return {
    id,
    title: `Game ${id}`,
    sortTitle: `game ${id}`,
    releaseDate: null,
    coverUrl: `/cover/${id}`,
    backgroundUrl: null,
    rating: null,
    genres: [],
    earlyAccess: false,
    versionCount: 1,
    totalSize: 0,
    state: "unplayed" as GameSummary["state"],
    minutesPlayed: 0,
    bookmarked: false,
    lastPlayedAt: null,
    maxPlayers: null,
    ...over,
  };
}

const local = (installed: number[] = [], updates: number[] = []) => ({
  installed: new Set(installed),
  updates: new Set(updates),
});
const view = (over: Partial<LibraryView> = {}): LibraryView => ({ ...DEFAULT_LIBRARY_VIEW, ...over });
const ids = (games: readonly GameSummary[]) => games.map((item) => item.id);

describe("library view", () => {
  it("keeps the server order for the default view", () => {
    const games = [game(3), game(1), game(2)];
    expect(ids(applyLibraryView(games, DEFAULT_LIBRARY_VIEW, local()))).toEqual([3, 1, 2]);
  });

  it("filters by status with this machine's installs and updates", () => {
    const games = [game(1), game(2, { bookmarked: true }), game(3), game(4, { bookmarked: true })];
    const state = local([1, 4], [4]);
    expect(ids(applyLibraryView(games, view({ status: "installed" }), state))).toEqual([1, 4]);
    expect(ids(applyLibraryView(games, view({ status: "notInstalled" }), state))).toEqual([2, 3]);
    expect(ids(applyLibraryView(games, view({ status: "favourites" }), state))).toEqual([2, 4]);
    expect(ids(applyLibraryView(games, view({ status: "updates" }), state))).toEqual([4]);
  });

  it("combines a genre with a status", () => {
    const games = [
      game(1, { genres: ["Action", "RPG"] }),
      game(2, { genres: ["RPG"] }),
      game(3, { genres: ["Puzzle"] }),
    ];
    expect(ids(applyLibraryView(games, view({ genre: "RPG" }), local()))).toEqual([1, 2]);
    expect(ids(applyLibraryView(games, view({ genre: "RPG", status: "installed" }), local([2, 3])))).toEqual([2]);
    expect(applyLibraryView(games, view({ genre: "Racing" }), local())).toEqual([]);
  });

  it("sorts biggest first and keeps the title order between equals", () => {
    const games = [
      game(1, { minutesPlayed: 10, totalSize: 5, rating: 70 }),
      game(2, { minutesPlayed: 0, totalSize: 9, rating: null }),
      game(3, { minutesPlayed: 90, totalSize: 5, rating: 91 }),
      game(4, { minutesPlayed: 0, totalSize: 1, rating: 0 }),
    ];
    expect(ids(applyLibraryView(games, view({ sort: "played" }), local()))).toEqual([3, 1, 2, 4]);
    expect(ids(applyLibraryView(games, view({ sort: "size" }), local()))).toEqual([2, 1, 3, 4]);
    // An unrated game ranks under one rated zero.
    expect(ids(applyLibraryView(games, view({ sort: "rating" }), local()))).toEqual([3, 1, 4, 2]);
  });

  it("puts never-played and undated games last for the date sorts", () => {
    const games = [
      game(1),
      game(2, { lastPlayedAt: "2026-03-01T10:00:00Z", releaseDate: "2019-05-01" }),
      game(3, { lastPlayedAt: "2026-05-01T10:00:00Z", releaseDate: "not a date" }),
      game(4, { releaseDate: "2024-01-01" }),
    ];
    expect(ids(applyLibraryView(games, view({ sort: "recent" }), local()))).toEqual([3, 2, 1, 4]);
    expect(ids(applyLibraryView(games, view({ sort: "released" }), local()))).toEqual([4, 2, 1, 3]);
  });

  it("does not mutate the list it was given", () => {
    const games = [game(1, { totalSize: 1 }), game(2, { totalSize: 2 })];
    applyLibraryView(games, view({ sort: "size" }), local());
    expect(ids(games)).toEqual([1, 2]);
  });

  it("needs the whole library for anything but the default view", () => {
    expect(isDefaultView(DEFAULT_LIBRARY_VIEW)).toBe(true);
    expect(viewNeedsFullLibrary(DEFAULT_LIBRARY_VIEW)).toBe(false);
    expect(viewNeedsFullLibrary(view({ sort: "recent" }))).toBe(true);
    expect(viewNeedsFullLibrary(view({ status: "installed" }))).toBe(true);
    expect(viewNeedsFullLibrary(view({ genre: "RPG" }))).toBe(true);
  });

  it("calls a sort alone unfiltered", () => {
    expect(hasFilters(view({ sort: "size" }))).toBe(false);
    expect(hasFilters(view({ status: "favourites" }))).toBe(true);
    expect(hasFilters(view({ genre: "RPG" }))).toBe(true);
  });
});

describe("library genres and counts", () => {
  const games = [
    game(1, { genres: ["RPG", "Action"], bookmarked: true }),
    game(2, { genres: ["Action"] }),
    game(3, { genres: [] }),
    game(4, { genres: ["action", ""] }),
  ];

  it("lists genres A–Z with their game counts", () => {
    expect(libraryGenres(games)).toEqual([
      { genre: "action", count: 1 },
      { genre: "Action", count: 2 },
      { genre: "RPG", count: 1 },
    ]);
  });

  it("counts every status inside the chosen genre", () => {
    expect(statusCounts(games, null, local([1, 2], [2]))).toEqual({
      all: 4,
      installed: 2,
      notInstalled: 2,
      favourites: 1,
      updates: 1,
    });
    expect(statusCounts(games, "RPG", local([2]))).toEqual({
      all: 1,
      installed: 0,
      notInstalled: 1,
      favourites: 1,
      updates: 0,
    });
  });
});

describe("stored library view", () => {
  it("round-trips a view", () => {
    const stored = view({ status: "favourites", genre: "RPG", sort: "played" });
    expect(parseLibraryView(serializeLibraryView(stored))).toEqual(stored);
  });

  it("falls back field by field on anything it does not know", () => {
    expect(parseLibraryView(null)).toEqual(DEFAULT_LIBRARY_VIEW);
    expect(parseLibraryView("")).toEqual(DEFAULT_LIBRARY_VIEW);
    expect(parseLibraryView("{nope")).toEqual(DEFAULT_LIBRARY_VIEW);
    expect(parseLibraryView("[1,2]")).toEqual(DEFAULT_LIBRARY_VIEW);
    expect(parseLibraryView('"installed"')).toEqual(DEFAULT_LIBRARY_VIEW);
    expect(parseLibraryView(JSON.stringify({ status: "deleted", sort: "size", genre: 4 }))).toEqual(
      view({ sort: "size" }),
    );
    expect(parseLibraryView(JSON.stringify({ status: "installed", sort: "random", genre: "  " }))).toEqual(
      view({ status: "installed" }),
    );
  });
});

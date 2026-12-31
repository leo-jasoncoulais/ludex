import { describe, expect, it } from "vitest";
import type { GameSummary, InstalledGame } from "@/lib/types";
import { buildHomeRails, homeLead } from "./home-rails";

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

function install(gameId: number, over: Partial<InstalledGame> = {}): InstalledGame {
  return {
    gameId,
    versionId: gameId,
    title: `Game ${gameId}`,
    version: null,
    installPath: `/games/${gameId}`,
    executable: null,
    sizeBytes: 1,
    installedAt: "2026-01-01T00:00:00Z",
    lastLaunchedAt: null,
    ...over,
  };
}

describe("home rails", () => {
  const library = [game(1), game(2, { bookmarked: true }), game(3), game(4)];

  it("orders Continue by the last launch and skips installs never launched", () => {
    const installed = [
      install(1, { lastLaunchedAt: "2026-02-01T00:00:00Z" }),
      install(2, { lastLaunchedAt: "2026-03-01T00:00:00Z" }),
      install(3),
    ];
    const rails = buildHomeRails({ library, installed, recent: installed, updates: new Set() });
    const continued = rails.find((rail) => rail.id === "continue");
    expect(continued?.entries.map((entry) => entry.game.id)).toEqual([2, 1]);
    expect(homeLead(rails)?.entry.game.id).toBe(2);
  });

  it("drops empty rails and keeps the fixed order", () => {
    const rails = buildHomeRails({ library, installed: [install(3)], recent: [], updates: new Set([3]) });
    expect(rails.map((rail) => rail.id)).toEqual(["installed", "favourites", "updates", "library"]);
    expect(rails.find((rail) => rail.id === "library")?.entries.map((entry) => entry.game.id)).toEqual([1, 2, 4]);
    expect(rails.find((rail) => rail.id === "updates")?.entries[0]).toMatchObject({ installed: true, update: true });
  });

  it("gives an install the server does not know a tile of its own", () => {
    const rails = buildHomeRails({ library: [], installed: [install(9, { title: "Orphan" })], recent: [], updates: new Set() });
    expect(rails[0]?.entries[0]?.game).toMatchObject({ id: 9, title: "Orphan", coverUrl: null });
  });

  it("caps a rail and reports what it left out", () => {
    const many = Array.from({ length: 30 }, (_, index) => game(index + 1));
    const rails = buildHomeRails({ library: many, installed: [], recent: [], updates: new Set(), limit: 10 });
    expect(rails[0]?.entries).toHaveLength(10);
    expect(rails[0]?.more).toBe(20);
  });

  it("has no lead on an empty library", () => {
    expect(homeLead(buildHomeRails({ library: [], installed: [], recent: [], updates: new Set() }))).toBeNull();
  });
});

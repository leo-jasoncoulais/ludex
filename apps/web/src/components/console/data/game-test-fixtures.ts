import type { GameDetail, GameVersion, InstalledGame, InstallJob } from "@/lib/types";

/** Hand-built rows for the game page tests; every field a rule reads is explicit. */

export function version(id: number, over: Partial<GameVersion> = {}): GameVersion {
  return {
    id,
    fileName: `game-${id}.zip`,
    size: 1024 ** 3,
    version: `1.${id}`,
    releaseDate: "2024-03-03T00:00:00Z",
    earlyAccess: false,
    archiveFormat: "zip",
    downloadUrl: `/api/versions/${id}/download`,
    ...over,
  };
}

export function detail(over: Partial<GameDetail> = {}): GameDetail {
  return {
    id: 7,
    title: "Outer Wilds",
    sortTitle: "outer wilds",
    releaseDate: "2019-05-28T00:00:00Z",
    coverUrl: "/cover/7",
    backgroundUrl: "/bg/7",
    rating: 85,
    genres: ["Adventure", "Puzzle", "Exploration"],
    earlyAccess: false,
    versionCount: 2,
    totalSize: 12 * 1024 ** 3,
    state: "playing" as GameDetail["state"],
    minutesPlayed: 125,
    bookmarked: false,
    lastPlayedAt: null,
    maxPlayers: 1,
    description: "A mystery.",
    screenshots: ["/shot/1", "/shot/2"],
    trailers: [],
    videos: [],
    developers: ["Mobius Digital"],
    publishers: ["Annapurna Interactive"],
    tags: ["Space"],
    ageRating: 12,
    provider: null,
    altTitles: [],
    versions: [version(2), version(1)],
    defaultVersionId: 2,
    launch: {
      executable: "OuterWilds.exe",
      parameters: null,
      installerExecutable: null,
      installerParameters: null,
      uninstallerExecutable: null,
      uninstallerParameters: null,
    },
    ...over,
  };
}

export function install(over: Partial<InstalledGame> = {}): InstalledGame {
  return {
    gameId: 7,
    versionId: 2,
    title: "Outer Wilds",
    version: "1.2",
    installPath: "/games/outer-wilds",
    executable: "OuterWilds.exe",
    sizeBytes: 8 * 1024 ** 3,
    installedAt: "2026-01-01T00:00:00Z",
    lastLaunchedAt: null,
    ...over,
  };
}

export function job(over: Partial<InstallJob> = {}): InstallJob {
  return {
    jobId: "job-1",
    gameId: 7,
    versionId: 2,
    phase: "downloading",
    bytesDone: 250,
    bytesTotal: 1000,
    speedBps: 50,
    message: null,
    installPath: null,
    stream: false,
    resumable: true,
    entriesDone: null,
    entriesTotal: null,
    currentEntry: null,
    resumedEntries: null,
    reconnecting: false,
    attempt: 0,
    lastError: null,
    stalledForMs: null,
    nextRetryAt: null,
    httpStatus: null,
    waitingForNetwork: false,
    queuePosition: null,
    ...over,
  } as InstallJob;
}

import { describe, expect, it } from "vitest";
import {
  defaultVersion,
  descriptionParagraphs,
  findCachedSummary,
  gameFacts,
  gameMedia,
  gameMetaItems,
  gameStateTags,
  gameTabs,
  installFacts,
  installSourceLabel,
  isLongDescription,
  offlineGameDetail,
  stepGameTab,
  stepMedia,
  versionRows,
  withBookmark,
  type GameTagInput,
} from "./game-view";
import { detail, install, job, version } from "./game-test-fixtures";

const tagInput = (over: Partial<GameTagInput> = {}): GameTagInput => ({
  installed: false,
  running: false,
  update: false,
  bookmarked: false,
  earlyAccess: false,
  offline: false,
  archiveMissing: false,
  ...over,
});

describe("game tabs", () => {
  it("drops launch options for a ROM, which has none of its own", () => {
    expect(gameTabs(undefined)).toEqual(["overview", "saves", "options", "controller", "properties"]);
    expect(gameTabs("rom")).toEqual(["overview", "saves", "controller", "properties"]);
  });

  it("steps on the bumpers and stops at both ends, like the shell tabs", () => {
    const tabs = gameTabs(undefined);
    expect(stepGameTab(tabs, "overview", 1)).toBe("saves");
    expect(stepGameTab(tabs, "overview", -1)).toBe("overview");
    expect(stepGameTab(tabs, "properties", 1)).toBe("properties");
    expect(stepGameTab(tabs, "properties", -1)).toBe("controller");
  });
});

describe("meta line", () => {
  it("goes from what the game is to what the player did with it", () => {
    const items = gameMetaItems({ game: detail({ lastPlayedAt: null }) });
    expect(items[0]).toBe("2019");
    expect(items[1]).toBe("Adventure, Puzzle");
    expect(items[2]).toBe("Mobius Digital / Annapurna Interactive");
    expect(items.some((item) => item.includes("played"))).toBe(true);
    expect(items[items.length - 1]).toBe("85 / 100");
  });

  it("names a self-published studio once and prefers the size on disk", () => {
    const game = detail({ publishers: ["Mobius Digital"], minutesPlayed: 0, rating: null });
    const items = gameMetaItems({ game, installed: install({ sizeBytes: 8 * 1024 ** 3 }) });
    expect(items).toContain("Mobius Digital");
    expect(items.some((item) => item.includes("/"))).toBe(false);
    expect(items.some((item) => item.startsWith("8"))).toBe(true);
    expect(items.some((item) => item.includes("played"))).toBe(false);
  });

  it("uses the desktop playtime when it has one", () => {
    const items = gameMetaItems({ game: detail({ minutesPlayed: 0 }), playtimeSeconds: 7200 });
    expect(items.some((item) => item.includes("played"))).toBe(true);
  });
});

describe("state tags", () => {
  it("says Not installed for a game with nothing on this device", () => {
    expect(gameStateTags(tagInput()).map((tag) => tag.id)).toEqual(["notInstalled"]);
  });

  it("puts a running game first and never calls it merely installed", () => {
    const ids = gameStateTags(tagInput({ installed: true, running: true, update: true })).map((tag) => tag.id);
    expect(ids).toEqual(["running", "update"]);
  });

  it("shows the percent of a moving job and hides it for a queued one", () => {
    const moving = gameStateTags(tagInput({ job: job(), percent: 25.9, phaseLabel: "Downloading" }));
    expect(moving[0]).toMatchObject({ id: "installing", label: "Downloading 25%", tone: "signal" });
    const queued = gameStateTags(tagInput({ job: job({ phase: "queued" }), percent: 0, phaseLabel: "Queued" }));
    expect(queued[0]?.label).toBe("Queued");
    const paused = gameStateTags(tagInput({ job: job({ phase: "paused" }), percent: 40, phaseLabel: "Paused" }));
    expect(paused[0]).toMatchObject({ label: "Paused 40%", tone: "default" });
  });

  it("keeps Installed next to an update that is downloading", () => {
    const ids = gameStateTags(tagInput({ installed: true, job: job(), percent: 10 })).map((tag) => tag.id);
    expect(ids).toEqual(["installing", "installed"]);
  });

  it("names the newer version and flags a missing archive only when nothing is installed", () => {
    expect(gameStateTags(tagInput({ installed: true, update: true, updateLabel: "2.0" }))[1]?.label).toContain("2.0");
    expect(gameStateTags(tagInput({ archiveMissing: true })).map((tag) => tag.id)).toContain("missing");
    expect(gameStateTags(tagInput({ archiveMissing: true, installed: true })).map((tag) => tag.id)).not.toContain("missing");
  });

  it("adds offline, favourite, early access and ROM marks", () => {
    const ids = gameStateTags(tagInput({ installed: true, offline: true, bookmarked: true, earlyAccess: true, kind: "rom" })).map((tag) => tag.id);
    expect(ids).toEqual(["installed", "offline", "favourite", "earlyAccess", "rom"]);
  });
});

describe("facts", () => {
  it("lists what is known and leaves the rest out", () => {
    const ids = gameFacts(detail({ publishers: [], tags: [], platform: null })).map((fact) => fact.id);
    expect(ids).toEqual(["developer", "released", "genres", "players", "age", "rating"]);
  });

  it("words the player count", () => {
    const players = (maxPlayers: number | null) => gameFacts(detail({ maxPlayers })).find((fact) => fact.id === "players")?.value;
    expect(players(1)).toBe("Single-player");
    expect(players(4)).toBe("Up to 4 players");
    expect(players(null)).toBeUndefined();
  });

  it("says Not rated rather than nothing", () => {
    expect(gameFacts(detail({ ageRating: null })).find((fact) => fact.id === "age")?.value).toBe("Not rated");
  });

  it("describes an install, including one that was never launched", () => {
    const facts = installFacts(install({ source: "steam" }));
    expect(facts.find((fact) => fact.id === "source")?.value).toBe("Steam");
    expect(facts.find((fact) => fact.id === "launched")?.value).toBe("Never");
    expect(facts.find((fact) => fact.id === "path")?.value).toBe("/games/outer-wilds");
    expect(installSourceLabel(undefined)).toBe("Ludex");
    expect(installSourceLabel("adopted")).toBe("Adopted");
  });
});

describe("description", () => {
  it("turns provider HTML into plain paragraphs", () => {
    expect(descriptionParagraphs("<p>One  line.</p><p>Two<br/>lines.</p>\n\n\nThree")).toEqual(["One line.", "Two lines.", "Three"]);
    expect(descriptionParagraphs(null)).toEqual([]);
  });

  it("calls a description long when it has many paragraphs or many words", () => {
    expect(isLongDescription(["Short."])).toBe(false);
    expect(isLongDescription(["a", "b", "c"])).toBe(true);
    expect(isLongDescription(["x".repeat(500)])).toBe(true);
  });
});

describe("media", () => {
  it("orders playable videos before screenshots and skips embeds", () => {
    const game = detail({
      videos: [
        { url: "https://youtube.com/watch?v=1", title: "Trailer", provider: "youtube", videoId: "1", thumbnailUrl: null },
        { url: "/media/intro.mp4", title: "", provider: "file", videoId: null, thumbnailUrl: "/thumb" },
      ] as never,
    });
    const media = gameMedia(game);
    expect(media.map((item) => item.kind)).toEqual(["video", "shot", "shot"]);
    expect(media[0]).toMatchObject({ kind: "video", title: "Outer Wilds", poster: "/thumb" });
  });

  it("stops at both ends of the viewer", () => {
    expect(stepMedia(0, -1, 4)).toBe(0);
    expect(stepMedia(0, 1, 4)).toBe(1);
    expect(stepMedia(3, 1, 4)).toBe(3);
    expect(stepMedia(2, 1, 0)).toBe(0);
  });
});

describe("versions", () => {
  it("marks the installed and the default row", () => {
    const rows = versionRows(detail(), install({ versionId: 1 }));
    expect(rows.map((row) => [row.id, row.installed, row.isDefault])).toEqual([
      [2, false, true],
      [1, true, false],
    ]);
    expect(rows[1]?.marks).toEqual(["Installed"]);
    expect(rows[0]?.detail).toContain("ZIP");
  });

  it("keeps a version whose archive is gone, as unavailable", () => {
    const game = detail({ versions: [version(2), version(1, { missing: true })], missingVersions: [version(9)] });
    const rows = versionRows(game, null);
    expect(rows.map((row) => [row.id, row.available])).toEqual([
      [2, true],
      [1, false],
      [9, false],
    ]);
  });

  it("starts an install from the pin, else the first row, unless one was chosen", () => {
    expect(defaultVersion(detail())?.id).toBe(2);
    expect(defaultVersion(detail({ defaultVersionId: null }))?.id).toBe(2);
    expect(defaultVersion(detail(), 1)?.id).toBe(1);
    expect(defaultVersion(detail({ versions: [] }))).toBeNull();
  });
});

describe("offline page", () => {
  it("builds a playable page from the install row alone", () => {
    const page = offlineGameDetail(install({ lastLaunchedAt: "2026-02-02T00:00:00Z" }));
    expect(page).toMatchObject({ id: 7, title: "Outer Wilds", versions: [], description: null, lastPlayedAt: "2026-02-02T00:00:00Z" });
    expect(page.launch.executable).toBe("OuterWilds.exe");
  });

  it("uses the cached library row for art and progress when there is one", () => {
    const summary = { ...detail(), bookmarked: true };
    const page = offlineGameDetail(install(), summary);
    expect(page.coverUrl).toBe("/cover/7");
    expect(page.bookmarked).toBe(true);
    expect(page.genres).toEqual(["Adventure", "Puzzle", "Exploration"]);
  });

  it("finds a game in plain and infinite library answers", () => {
    const row = detail();
    expect(findCachedSummary([{ items: [row] }], 7)?.id).toBe(7);
    expect(findCachedSummary([undefined, { pages: [{ items: [] }, { items: [row] }] }], 7)?.id).toBe(7);
    expect(findCachedSummary([{ items: [row] }, "noise", null], 8)).toBeNull();
  });
});

describe("favourite in the cache", () => {
  const row = detail({ bookmarked: false });
  const other = detail({ id: 8 });

  it("flips the game in a plain list and leaves the others alone", () => {
    const list = { items: [row, other], total: 2 };
    const next = withBookmark(list, 7, true);
    expect(next.items[0]?.bookmarked).toBe(true);
    expect(next.items[1]).toBe(other);
    expect(next.total).toBe(2);
    expect(list.items[0]?.bookmarked).toBe(false);
  });

  it("flips the game inside the pages of the infinite library", () => {
    const pages = { pages: [{ items: [other] }, { items: [row] }], pageParams: [1, 2] };
    const next = withBookmark(pages, 7, true);
    expect(next.pages[1]?.items[0]?.bookmarked).toBe(true);
    expect(next.pages[0]).toBe(pages.pages[0]);
    expect(next.pageParams).toEqual([1, 2]);
  });

  it("returns the very same object when nothing changes", () => {
    const list = { items: [other] };
    expect(withBookmark(list, 7, true)).toBe(list);
    const same = { items: [detail({ bookmarked: true })] };
    expect(withBookmark(same, 7, true)).toBe(same);
    const pages = { pages: [{ items: [other] }] };
    expect(withBookmark(pages, 7, true)).toBe(pages);
  });

  it("ignores cache entries of another shape", () => {
    expect(withBookmark(undefined, 7, true)).toBeUndefined();
    expect(withBookmark(42, 7, true)).toBe(42);
    const count = { missing: 3 };
    expect(withBookmark(count, 7, true)).toBe(count);
  });
});

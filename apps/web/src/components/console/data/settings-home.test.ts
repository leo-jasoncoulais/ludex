// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_HOME_PREFS,
  HOME_PREFS_KEY,
  HOME_RAIL_IDS,
  canHideHomeRail,
  getHomePrefs,
  isDefaultHomePrefs,
  mergeHomePrefs,
  readHomePrefs,
  resetHomePrefs,
  resetHomePrefsStore,
  sanitizeHomePrefs,
  setHomeArtworkWall,
  setHomePrefs,
  setHomeRailShown,
  setHomeStart,
  updateHomePrefs,
  visibleHomeRails,
} from "./settings-home";

beforeEach(() => {
  localStorage.clear();
  resetHomePrefsStore();
});

describe("home preferences: sanitising", () => {
  it("ships every rail, Home as the start tab and the artwork wall", () => {
    expect(DEFAULT_HOME_PREFS.startOn).toBe("home");
    expect(DEFAULT_HOME_PREFS.artworkWall).toBe(true);
    expect(visibleHomeRails(DEFAULT_HOME_PREFS)).toEqual([...HOME_RAIL_IDS]);
    expect(isDefaultHomePrefs(sanitizeHomePrefs(null))).toBe(true);
  });

  it("never trusts a stored document", () => {
    const prefs = sanitizeHomePrefs({
      rails: { continue: false, installed: "no", bogus: true },
      startOn: "settings",
      artworkWall: "yes",
    });
    expect(prefs.rails).toEqual({ continue: false, installed: true, favourites: true, updates: true, library: true });
    expect(prefs.startOn).toBe("home");
    expect(prefs.artworkWall).toBe(true);
    expect(sanitizeHomePrefs("nope")).toEqual(DEFAULT_HOME_PREFS);
    expect(sanitizeHomePrefs({ rails: 4 })).toEqual(DEFAULT_HOME_PREFS);
  });

  it("gives the rails back to a document that hides all of them", () => {
    const hidden = Object.fromEntries(HOME_RAIL_IDS.map((id) => [id, false]));
    expect(visibleHomeRails(sanitizeHomePrefs({ rails: hidden, startOn: "library" }))).toEqual([...HOME_RAIL_IDS]);
    expect(sanitizeHomePrefs({ rails: hidden, startOn: "library" }).startOn).toBe("library");
  });

  it("does not hand out the default object itself", () => {
    const prefs = sanitizeHomePrefs(undefined);
    prefs.rails.continue = false;
    expect(DEFAULT_HOME_PREFS.rails.continue).toBe(true);
  });

  it("merges a per-rail patch without dropping the other rails", () => {
    const next = mergeHomePrefs(DEFAULT_HOME_PREFS, { rails: { updates: false }, startOn: "library" });
    expect(next.rails).toEqual({ ...DEFAULT_HOME_PREFS.rails, updates: false });
    expect(next.startOn).toBe("library");
    expect(next.artworkWall).toBe(true);
  });

  it("keeps Home's order and refuses to hide the last rail", () => {
    const one = sanitizeHomePrefs({
      rails: { continue: false, installed: false, favourites: true, updates: false, library: false },
    });
    expect(visibleHomeRails(one)).toEqual(["favourites"]);
    expect(canHideHomeRail(one, "favourites")).toBe(false);
    // A hidden rail can always be shown again.
    expect(canHideHomeRail(one, "continue")).toBe(true);
    expect(canHideHomeRail(DEFAULT_HOME_PREFS, "continue")).toBe(true);
  });
});

describe("home preferences: store", () => {
  it("reads defaults from an empty or broken storage", () => {
    expect(readHomePrefs(null)).toEqual(DEFAULT_HOME_PREFS);
    localStorage.setItem(HOME_PREFS_KEY, "{not json");
    expect(readHomePrefs(localStorage)).toEqual(DEFAULT_HOME_PREFS);
    expect(getHomePrefs()).toEqual(DEFAULT_HOME_PREFS);
  });

  it("persists a change and reads it back after a restart", () => {
    setHomeRailShown("updates", false);
    setHomeStart("library");
    setHomeArtworkWall(false);
    expect(JSON.parse(localStorage.getItem(HOME_PREFS_KEY) ?? "{}")).toMatchObject({
      startOn: "library",
      artworkWall: false,
      rails: { updates: false, continue: true },
    });
    resetHomePrefsStore();
    expect(getHomePrefs().rails.updates).toBe(false);
    expect(getHomePrefs().startOn).toBe("library");
    expect(getHomePrefs().artworkWall).toBe(false);
  });

  it("keeps the same snapshot when nothing changed", () => {
    const before = getHomePrefs();
    expect(setHomePrefs({ ...before, rails: { ...before.rails } })).toBe(before);
    expect(updateHomePrefs({})).toBe(before);
  });

  it("refuses to hide the only rail left", () => {
    for (const id of HOME_RAIL_IDS.slice(1)) setHomeRailShown(id, false);
    expect(visibleHomeRails(getHomePrefs())).toEqual(["continue"]);
    const snapshot = getHomePrefs();
    expect(setHomeRailShown("continue", false)).toBe(snapshot);
    expect(getHomePrefs().rails.continue).toBe(true);
  });

  it("resets to the defaults", () => {
    setHomeRailShown("library", false);
    setHomeStart("library");
    expect(isDefaultHomePrefs(resetHomePrefs())).toBe(true);
    expect(isDefaultHomePrefs(readHomePrefs(localStorage))).toBe(true);
  });

  it("stays usable when storage refuses the write", () => {
    const spy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    try {
      expect(setHomeStart("library").startOn).toBe("library");
      expect(getHomePrefs().startOn).toBe("library");
    } finally {
      spy.mockRestore();
    }
  });
});

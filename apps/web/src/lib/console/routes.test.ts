import { describe, expect, it } from "vitest";
import {
  CONSOLE_ROOT,
  CONSOLE_TABS,
  LEGACY_CONSOLE_ROOT,
  consoleLocationFor,
  consolePathFor,
  consoleStackFor,
  legacyConsoleRedirect,
  stepTab,
  tabForSurface,
} from "@/lib/console/routes";

describe("console route table", () => {
  it("parses every deep link the shell and the desktop can send", () => {
    expect(consoleLocationFor("/console")?.surface).toBe("home");
    expect(consoleLocationFor("/console/")?.surface).toBe("home");
    expect(consoleLocationFor("/console/library")?.surface).toBe("library");
    expect(consoleLocationFor("/console/game/42")).toMatchObject({ surface: "game", gameId: 42 });
    expect(consoleLocationFor("/console/settings")).toMatchObject({ surface: "settings", section: null });
    expect(consoleLocationFor("/console/settings/display")).toMatchObject({ surface: "settings", section: "display" });
    expect(consoleLocationFor("/console/downloads")?.surface).toBe("downloads");
    expect(consoleLocationFor("/console/notifications")?.surface).toBe("notifications");
    expect(consoleLocationFor("/console/search")?.surface).toBe("search");
    expect(consoleLocationFor("/console/collections")?.surface).toBe("collections");
    expect(consoleLocationFor("/console/collections/3")).toMatchObject({ surface: "collection", collectionId: 3 });
    expect(consoleLocationFor("/console/power")?.surface).toBe("power");
  });

  it("does not hijack a desktop path", () => {
    expect(consoleLocationFor("/library")).toBeNull();
    expect(consoleLocationFor("/bigpicture")).toBeNull();
    expect(consoleLocationFor("/")).toBeNull();
    expect(consoleLocationFor("/consoles")).toBeNull();
  });

  it("falls back to home for an unknown or malformed console path", () => {
    expect(consoleLocationFor("/console/unknown")?.surface).toBe("home");
    expect(consoleLocationFor("/console/game/nope")?.surface).toBe("home");
    expect(consoleLocationFor("/console/game/0")?.surface).toBe("home");
    expect(consoleLocationFor("/console/collections/x")?.surface).toBe("collections");
  });

  it("builds the canonical path for every surface", () => {
    expect(consolePathFor("home")).toBe(CONSOLE_ROOT);
    expect(consolePathFor("library")).toBe("/console/library");
    expect(consolePathFor("game", { gameId: 7 })).toBe("/console/game/7");
    expect(consolePathFor("game")).toBe("/console/library");
    expect(consolePathFor("settings")).toBe("/console/settings");
    expect(consolePathFor("settings", { section: "controller" })).toBe("/console/settings/controller");
    expect(consolePathFor("collection", { collectionId: 4 })).toBe("/console/collections/4");
    expect(consolePathFor("notifications")).toBe("/console/notifications");
    expect(LEGACY_CONSOLE_ROOT).toBe("/bigpicture");
  });

  it("round-trips every tab", () => {
    for (const tab of CONSOLE_TABS) {
      expect(consoleLocationFor(consolePathFor(tab))?.surface).toBe(tab);
      expect(tabForSurface(tab)).toBe(tab);
    }
  });

  it("gives B somewhere to go under a deep link", () => {
    expect(consoleStackFor("/console")).toEqual(["/console"]);
    expect(consoleStackFor("/console/game/7")).toEqual(["/console", "/console/game/7"]);
    expect(consoleStackFor("/console/search")).toEqual(["/console/library", "/console/search"]);
    expect(consoleStackFor("/console/collections/2")).toEqual([
      "/console/library",
      "/console/collections",
      "/console/collections/2",
    ]);
    expect(consoleStackFor("/console/settings/audio")).toEqual(["/console/settings/audio"]);
    expect(consoleStackFor("/console/power")).toEqual(["/console"]);
  });

  it("steps the tabs with the bumpers without wrapping", () => {
    expect(stepTab("home", 1)).toBe("library");
    expect(stepTab("home", -1)).toBe("home");
    expect(stepTab("settings", 1)).toBe("settings");
    expect(stepTab("downloads", -1)).toBe("library");
  });

  it("redirects /bigpicture to /console for one release", () => {
    expect(legacyConsoleRedirect("/bigpicture")).toBe(CONSOLE_ROOT);
    expect(legacyConsoleRedirect("/bigpicture/")).toBe(CONSOLE_ROOT);
    expect(legacyConsoleRedirect("/console")).toBeNull();
    expect(legacyConsoleRedirect("/bigpicture/game/1")).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { mountedEntries, popPath, pushPath, replacePath, stackFromPath, switchTab, topKey, topPath } from "./stack";

describe("console screen stack", () => {
  it("builds the stack a deep link stands for", () => {
    const stack = stackFromPath("/console/game/7");
    expect(stack.tab).toBe("home");
    expect(stack.pushed.map((entry) => entry.path)).toEqual(["/console/game/7"]);
    expect(topPath(stack)).toBe("/console/game/7");
    expect(topPath(stackFromPath("/console/settings/audio"))).toBe("/console/settings/audio");
    expect(stackFromPath("/console/settings/audio").tab).toBe("settings");
  });

  it("pushes a screen and pops back to the very same tab entry", () => {
    const home = stackFromPath("/console");
    const homeKey = topKey(home);
    const game = pushPath(home, "/console/game/3");
    expect(topPath(game)).toBe("/console/game/3");
    expect(topKey(game)).not.toBe(homeKey);
    const back = popPath(game);
    expect(topPath(back)).toBe("/console");
    // Same key: Home was never unmounted, so its focus and scroll are intact.
    expect(topKey(back)).toBe(homeKey);
  });

  it("keeps visited tabs mounted across tab switches", () => {
    const home = stackFromPath("/console");
    const library = switchTab(home, "library");
    const libraryKey = topKey(library);
    const settings = switchTab(library, "settings", "/console/settings/display");
    const again = switchTab(settings, "library");
    expect(topKey(again)).toBe(libraryKey);
    expect(mountedEntries(again).map((entry) => entry.path)).toEqual([
      "/console",
      "/console/library",
      "/console/settings/display",
    ]);
    // Returning to Settings finds the section the player left.
    expect(topPath(switchTab(again, "settings"))).toBe("/console/settings/display");
  });

  it("treats a tab path as a tab switch, never as a push", () => {
    const stack = pushPath(pushPath(stackFromPath("/console"), "/console/game/3"), "/console/downloads");
    expect(stack.tab).toBe("downloads");
    expect(stack.pushed).toEqual([]);
  });

  it("drops pushed screens when the tab changes", () => {
    const stack = switchTab(pushPath(stackFromPath("/console/library"), "/console/game/9"), "home");
    expect(stack.pushed).toEqual([]);
    expect(topPath(stack)).toBe("/console");
  });

  it("returns Home from a tab root and stays put on Home", () => {
    const library = stackFromPath("/console/library");
    expect(topPath(popPath(library))).toBe("/console");
    const home = stackFromPath("/console");
    expect(popPath(home)).toBe(home);
  });

  it("replaces the top path without changing the screen's identity", () => {
    const settings = stackFromPath("/console/settings");
    const key = topKey(settings);
    const audio = replacePath(settings, "/console/settings/audio");
    expect(topPath(audio)).toBe("/console/settings/audio");
    expect(topKey(audio)).toBe(key);
    const pushed = pushPath(stackFromPath("/console"), "/console/collections");
    const pushedKey = topKey(pushed);
    const replaced = replacePath(pushed, "/console/collections/4");
    expect(topKey(replaced)).toBe(pushedKey);
    expect(topPath(replaced)).toBe("/console/collections/4");
  });

  it("is a no-op when the destination is already on top", () => {
    const stack = pushPath(stackFromPath("/console"), "/console/game/3");
    expect(pushPath(stack, "/console/game/3")).toBe(stack);
    expect(replacePath(stack, "/console/game/3")).toBe(stack);
    expect(switchTab(stackFromPath("/console"), "home").pushed).toEqual([]);
  });

  it("rebuilds from an outside navigation while keeping mounted tabs", () => {
    const library = switchTab(stackFromPath("/console"), "library");
    const libraryKey = library.tabs.library?.key;
    const next = stackFromPath("/console/game/5", library);
    expect(next.tab).toBe("home");
    expect(next.tabs.library?.key).toBe(libraryKey);
    expect(topPath(next)).toBe("/console/game/5");
  });
});

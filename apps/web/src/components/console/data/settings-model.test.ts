import { describe, expect, it } from "vitest";
import type { InstallLocation } from "@/lib/types";
import {
  SETTINGS_SECTION_IDS,
  SPEED_LIMIT_PRESETS,
  defaultLocation,
  labelFromPath,
  nearestPresetIndex,
  parseSecretList,
  parseSpeedLimit,
  parseWholeNumber,
  presetEnds,
  progressBetween,
  resolveSettingsSection,
  roundMbps,
  stepPreset,
  storageUsage,
  withDefaultLocation,
  withLocation,
  withoutLocation,
} from "./settings-model";

function location(over: Partial<InstallLocation>): InstallLocation {
  return { id: "a", label: "Games", path: "/games", kind: "install", default: false, ...over };
}

describe("settings sections", () => {
  it("keeps the ids other screens link to", () => {
    expect([...SETTINGS_SECTION_IDS]).toEqual([
      "general",
      "display",
      "audio",
      "controllers",
      "library",
      "home",
      "downloads",
      "system",
    ]);
  });

  it("opens the first section for a missing or unknown segment", () => {
    expect(resolveSettingsSection(null)).toBe("general");
    expect(resolveSettingsSection("")).toBe("general");
    expect(resolveSettingsSection("nope")).toBe("general");
    expect(resolveSettingsSection("library")).toBe("library");
    expect(resolveSettingsSection(" Display ")).toBe("display");
    expect(resolveSettingsSection("controller")).toBe("controllers");
    expect(resolveSettingsSection("about")).toBe("system");
  });
});

describe("steppers", () => {
  const presets = [0, 5, 10, 30, 60];

  it("steps along the presets and stops at the ends", () => {
    expect(stepPreset(presets, 5, 1)).toBe(10);
    expect(stepPreset(presets, 5, -1)).toBe(0);
    expect(stepPreset(presets, 60, 1)).toBe(60);
    expect(stepPreset(presets, 0, -1)).toBe(0);
    expect(stepPreset([], 7, 1)).toBe(7);
  });

  it("moves a hand-typed value to the next preset, never past it", () => {
    expect(stepPreset(presets, 12, 1)).toBe(30);
    expect(stepPreset(presets, 12, -1)).toBe(10);
    expect(stepPreset(presets, 400, -1)).toBe(60);
    expect(stepPreset(presets, -3, 1)).toBe(0);
  });

  it("knows which ends are reached", () => {
    expect(presetEnds(presets, 0)).toEqual({ canDecrease: false, canIncrease: true });
    expect(presetEnds(presets, 60)).toEqual({ canDecrease: true, canIncrease: false });
    expect(presetEnds(presets, 12)).toEqual({ canDecrease: true, canIncrease: true });
    expect(presetEnds([], 1)).toEqual({ canDecrease: false, canIncrease: false });
  });

  it("finds the closest preset and a meter position", () => {
    expect(nearestPresetIndex(presets, 7)).toBe(1);
    expect(nearestPresetIndex(presets, 8)).toBe(2);
    expect(nearestPresetIndex(presets, 1000)).toBe(4);
    expect(progressBetween(5, 0, 10)).toBe(0.5);
    expect(progressBetween(50, 0, 10)).toBe(1);
    expect(progressBetween(-1, 0, 10)).toBe(0);
    expect(progressBetween(1, 3, 3)).toBe(0);
  });

  it("parses and clamps a typed whole number", () => {
    expect(parseWholeNumber("12", 0, 60)).toBe(12);
    expect(parseWholeNumber(" 7.6 ", 0, 60)).toBe(8);
    expect(parseWholeNumber("900", 0, 60)).toBe(60);
    expect(parseWholeNumber("-4", 0, 60)).toBe(0);
    expect(parseWholeNumber("", 0, 60)).toBeNull();
    expect(parseWholeNumber("abc", 0, 60)).toBeNull();
    expect(parseWholeNumber(null, 0, 60)).toBeNull();
  });
});

describe("bandwidth", () => {
  it("offers ascending presets", () => {
    expect([...SPEED_LIMIT_PRESETS]).toEqual([...SPEED_LIMIT_PRESETS].sort((a, b) => a - b));
  });

  it("reads a typed cap in Mb/s", () => {
    expect(parseSpeedLimit("25")).toBe(25);
    expect(parseSpeedLimit("8,55")).toBe(8.6);
    expect(parseSpeedLimit("0")).toBeNull();
    expect(parseSpeedLimit("-3")).toBeNull();
    expect(parseSpeedLimit("fast")).toBeNull();
    expect(parseSpeedLimit("999999")).toBe(10_000);
    expect(roundMbps(19.96)).toBe(20);
    expect(roundMbps(8.44)).toBe(8.4);
  });
});

describe("lists", () => {
  it("splits secrets on lines and commas, without blanks or duplicates", () => {
    expect(parseSecretList(" one \n two, one ,,\n")).toEqual(["one", "two"]);
    expect(parseSecretList("")).toEqual([]);
  });
});

describe("library locations", () => {
  const list: InstallLocation[] = [
    location({ id: "a", label: "Fast", path: "/mnt/fast/Games", default: true }),
    location({ id: "b", label: "Big", path: "/mnt/big/Games" }),
    location({ id: "c", label: "Downloads", path: "/mnt/big/Downloads", kind: "download", default: true }),
  ];

  it("finds the default of a kind, or the first one", () => {
    expect(defaultLocation(list, "install")?.id).toBe("a");
    expect(defaultLocation(list, "download")?.id).toBe("c");
    expect(defaultLocation(list, "temp")).toBeNull();
    expect(defaultLocation([location({ id: "x" })], "install")?.id).toBe("x");
  });

  it("moves the default inside one kind only", () => {
    const next = withDefaultLocation(list, 1);
    expect(next.map((entry) => entry.default)).toEqual([false, true, true]);
    expect(withDefaultLocation(list, 9)).toEqual(list);
  });

  it("keeps the last install folder", () => {
    expect(withoutLocation([list[0], list[2]], 0)).toEqual({ ok: false, reason: "last-install" });
    expect(withoutLocation(list, 9)).toEqual({ ok: false, reason: "missing" });
  });

  it("hands a removed default to the next folder of the kind", () => {
    const result = withoutLocation(list, 0);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.locations.map((entry) => entry.id)).toEqual(["b", "c"]);
    expect(result.locations[0].default).toBe(true);
    // A download folder may go even when it is the only one.
    const noDownload = withoutLocation(list, 2);
    expect(noDownload.ok && noDownload.locations.length).toBe(2);
  });

  it("adds a folder, defaulting the first of its kind and refusing a duplicate", () => {
    const added = withLocation(list, { label: " Scratch ", path: " /tmp/ludex ", kind: "temp" });
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.locations[3]).toEqual({ id: "", label: "Scratch", path: "/tmp/ludex", kind: "temp", default: true });
    const second = withLocation(list, { label: "More", path: "/mnt/more", kind: "install" });
    expect(second.ok && second.locations[3].default).toBe(false);
    expect(withLocation(list, { label: "Again", path: "/mnt/fast/Games/", kind: "install" })).toEqual({
      ok: false,
      reason: "duplicate",
    });
    // The same folder may serve two kinds.
    expect(withLocation(list, { label: "Dl", path: "/mnt/fast/Games", kind: "download" }).ok).toBe(true);
    expect(withLocation(list, { label: "", path: "/x", kind: "install" })).toEqual({ ok: false, reason: "empty" });
  });

  it("names a typed path after its last folder", () => {
    expect(labelFromPath("/mnt/games/Library/")).toBe("Library");
    expect(labelFromPath("D:\\Games")).toBe("Games");
    expect(labelFromPath("/")).toBe("/");
  });

  it("reads storage usage and warns when a volume fills up", () => {
    expect(storageUsage(null, 100)).toEqual({ used: null, tone: "ok" });
    expect(storageUsage(50, 0)).toEqual({ used: null, tone: "ok" });
    expect(storageUsage(50, 100)).toEqual({ used: 0.5, tone: "ok" });
    expect(storageUsage(10, 100).tone).toBe("warn");
    expect(storageUsage(2, 100).tone).toBe("danger");
    expect(storageUsage(500, 100).used).toBe(0);
  });
});

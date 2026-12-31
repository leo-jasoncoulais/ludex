import { describe, expect, it } from "vitest";
import type { GameExecutable, LaunchOptions } from "@/lib/types";
import {
  baseName,
  compatToolOptions,
  envEntries,
  executableOptions,
  frameLimitLabel,
  parseEnvLine,
  parseResolution,
  resolutionOptions,
  stepFrameLimit,
  switchBlockedReason,
  withEnv,
} from "./game-options";

const gamescope = { path: "/usr/bin/gamescope", version: "3.14", hdr: true, adaptiveSync: true, filters: ["fsr"] };
const scan = (over: Record<string, unknown> = {}) =>
  ({ linux: true, gamescope, displayCapabilities: { outputs: [], active: null }, ...over }) as never;

describe("per-game switches", () => {
  it("needs a game window tool for the game window", () => {
    expect(switchBlockedReason("wrapper", { scan: scan(), wrapperOn: false, overlayKnown: true })).toBeNull();
    expect(switchBlockedReason("wrapper", { scan: scan({ gamescope: null }), wrapperOn: false, overlayKnown: true })).toContain("game window tool");
    expect(switchBlockedReason("wrapper", { scan: scan({ linux: false }), wrapperOn: false, overlayKnown: true })).not.toBeNull();
  });

  it("only caps frames, sends HDR or syncs inside the game window", () => {
    for (const id of ["frameLimit", "hdr", "adaptiveSync"] as const) {
      expect(switchBlockedReason(id, { scan: scan(), wrapperOn: false, overlayKnown: true })).toContain("game window first");
      expect(switchBlockedReason(id, { scan: scan(), wrapperOn: true, overlayKnown: true })).toBeNull();
      expect(switchBlockedReason(id, { scan: scan({ linux: false }), wrapperOn: true, overlayKnown: true })).toContain("does not run games through a game window");
    }
  });

  it("refuses HDR when the tool or the display cannot do it", () => {
    const oldTool = scan({ gamescope: { ...gamescope, hdr: false } });
    expect(switchBlockedReason("hdr", { scan: oldTool, wrapperOn: true, overlayKnown: true })).toContain("cannot send HDR");
    const sdr = scan({ displayCapabilities: { outputs: [{ connector: "DP-1", hdr: "incapable", vrr: "capable" }], active: "DP-1" } });
    expect(switchBlockedReason("hdr", { scan: sdr, wrapperOn: true, overlayKnown: true })).toContain("no HDR support");
    expect(switchBlockedReason("adaptiveSync", { scan: sdr, wrapperOn: true, overlayKnown: true })).toBeNull();
  });

  it("keeps the overlay and audio switches to builds that have them", () => {
    expect(switchBlockedReason("overlay", { scan: scan(), wrapperOn: false, overlayKnown: true })).toBeNull();
    expect(switchBlockedReason("overlay", { scan: scan(), wrapperOn: false, overlayKnown: false })).not.toBeNull();
    expect(switchBlockedReason("audioDevice", { scan: scan({ linux: false }), wrapperOn: false, overlayKnown: true })).toContain("Linux audio");
    expect(switchBlockedReason("audioDevice", { scan: null, wrapperOn: false, overlayKnown: true })).not.toBeNull();
  });
});

describe("frame limit", () => {
  it("walks a fixed list of caps and stops at both ends", () => {
    expect(stepFrameLimit(60, 1)).toBe(72);
    expect(stepFrameLimit(60, -1)).toBe(45);
    expect(stepFrameLimit(0, -1)).toBe(0);
    expect(stepFrameLimit(240, 1)).toBe(240);
  });

  it("snaps a hand-typed value to the nearest cap in the direction pressed", () => {
    expect(stepFrameLimit(50, 1)).toBe(60);
    expect(stepFrameLimit(50, -1)).toBe(45);
    expect(stepFrameLimit(300, -1)).toBe(240);
  });

  it("labels no cap in words", () => {
    expect(frameLimitLabel(0)).toBe("No limit");
    expect(frameLimitLabel(60)).toBe("60 fps");
  });
});

describe("resolution", () => {
  it("lists the common sizes and keeps an unusual current one", () => {
    expect(resolutionOptions({ width: 1920, height: 1080 }).some((option) => option.value === "1920x1080")).toBe(true);
    const odd = resolutionOptions({ width: 1366, height: 768 });
    expect(odd[0]).toEqual({ value: "1366x768", label: "1366 × 768" });
    expect(resolutionOptions({ width: 0, height: 0 }).some((option) => option.value === "0x0")).toBe(false);
  });

  it("parses a picked value", () => {
    expect(parseResolution("2560x1440")).toEqual({ width: 2560, height: 1440 });
    expect(parseResolution("big")).toBeNull();
  });
});

describe("environment variables", () => {
  const options = { env: { B: "2", A: "1", PULSE_SINK: "hdmi" } } as unknown as LaunchOptions;

  it("lists variables in a stable order and can hide the ones a switch owns", () => {
    expect(envEntries(options.env, ["PULSE_SINK"])).toEqual([
      { key: "A", value: "1" },
      { key: "B", value: "2" },
    ]);
  });

  it("reads one NAME=value line", () => {
    expect(parseEnvLine(" DXVK_HUD = fps,frametimes ")).toEqual({ ok: true, entry: { key: "DXVK_HUD", value: "fps,frametimes" } });
    expect(parseEnvLine("WINEDLLOVERRIDES=d3d11=n,b")).toEqual({ ok: true, entry: { key: "WINEDLLOVERRIDES", value: "d3d11=n,b" } });
    expect(parseEnvLine("EMPTY=")).toEqual({ ok: true, entry: { key: "EMPTY", value: "" } });
  });

  it("refuses a line that is not a variable", () => {
    expect(parseEnvLine("no equals").ok).toBe(false);
    expect(parseEnvLine("=value").ok).toBe(false);
    expect(parseEnvLine("1BAD=x").ok).toBe(false);
    expect(parseEnvLine("WITH SPACE=x").ok).toBe(false);
  });

  it("sets and removes a variable without touching the others", () => {
    expect(withEnv(options, "C", "3").env).toEqual({ A: "1", B: "2", C: "3", PULSE_SINK: "hdmi" });
    expect(withEnv(options, "A", null).env).toEqual({ B: "2", PULSE_SINK: "hdmi" });
    expect(options.env).toHaveProperty("A");
  });
});

describe("pickers", () => {
  const exe = (path: string, over: Partial<GameExecutable> = {}): GameExecutable =>
    ({ path, name: baseName(path), sizeBytes: 1024, modifiedAt: null, kind: "launch", recommended: false, ...over }) as GameExecutable;

  it("puts the recommended program first and leaves installers out", () => {
    const options = executableOptions(
      [exe("tools/config.exe", { kind: "other" }), exe("setup.exe", { kind: "installer" }), exe("bin/game.exe", { recommended: true }), exe("launcher.exe")],
      "bin/game.exe",
    );
    expect(options.map((option) => option.value)).toEqual(["bin/game.exe", "launcher.exe", "tools/config.exe"]);
    expect(options[0]?.detail).toContain("Recommended");
  });

  it("keeps a current choice that is no longer in the folder", () => {
    const options = executableOptions([exe("game.exe")], "old/gone.exe");
    expect(options[0]).toMatchObject({ value: "old/gone.exe", label: "gone.exe" });
  });

  it("lists compatibility tools after Best available and keeps an unknown saved one", () => {
    const tools = [{ id: "ge-9", name: "GE-Proton 9", kind: "proton", version: "9.1", source: "steam" }] as never;
    expect(compatToolOptions(tools, "").map((option) => option.value)).toEqual(["", "ge-9"]);
    expect(compatToolOptions(tools, "gone").at(-1)).toMatchObject({ value: "gone" });
  });

  it("takes the file name of a path", () => {
    expect(baseName("C:\\Games\\X\\game.exe")).toBe("game.exe");
    expect(baseName("bin/game")).toBe("game");
  });
});

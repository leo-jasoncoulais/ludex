import { describe, expect, it } from "vitest";
import { presetProfile } from "@/lib/controller-profiles";
import type { ControllerProfilesResponse } from "@/lib/types";
import { ACCOUNT_PROFILE, CUSTOM_PROFILE, TUNING_RANGES, gameProfileChoice, stepTuning, tuningAtEdge, tuningProgress, withGameProfile } from "./game-controller";

const response = (over: Partial<ControllerProfilesResponse> = {}): ControllerProfilesResponse => ({ global: null, games: [], presets: [], ...over });
const entry = (gameId: number | null, profile = presetProfile("xbox")) => ({ gameId, gameTitle: null, profile, updatedAt: "2026-01-01T00:00:00Z" });

describe("per-game controller profile", () => {
  it("follows the account when the game has no override", () => {
    const choice = gameProfileChoice(response(), 7);
    expect(choice.value).toBe(ACCOUNT_PROFILE);
    expect(choice.override).toBeNull();
    expect(choice.options[0]).toMatchObject({ value: ACCOUNT_PROFILE, profile: null });
    expect(choice.options.slice(1).map((option) => option.value)).toEqual(["preset:xbox", "preset:dualsense", "preset:steamdeck", "preset:generic"]);
  });

  it("still offers the presets before the server answers", () => {
    const choice = gameProfileChoice(undefined, 7);
    expect(choice.options).toHaveLength(5);
    expect(choice.effective.name).toBe(presetProfile("xbox").name);
  });

  it("uses the saved account profile as the effective one", () => {
    const account = { ...presetProfile("dualsense"), deadzone: 0.3 };
    const choice = gameProfileChoice(response({ global: entry(null, account) }), 7);
    expect(choice.effective.deadzone).toBe(0.3);
    expect(choice.options[0]?.detail).toBe(account.name);
  });

  it("recognises an override that is exactly a preset", () => {
    const choice = gameProfileChoice(response({ games: [entry(7, presetProfile("dualsense")), entry(8)] }), 7);
    expect(choice.value).toBe("preset:dualsense");
    expect(choice.override?.name).toBe(presetProfile("dualsense").name);
  });

  it("calls a tuned override Custom and keeps it in the list", () => {
    const tuned = { ...presetProfile("xbox"), deadzone: 0.4 };
    const choice = gameProfileChoice(response({ games: [entry(7, tuned)] }), 7);
    expect(choice.value).toBe(CUSTOM_PROFILE);
    expect(choice.options.at(-1)).toMatchObject({ value: CUSTOM_PROFILE, profile: tuned });
    expect(choice.effective).toBe(tuned);
  });

  it("ignores another game's override", () => {
    expect(gameProfileChoice(response({ games: [entry(8, { ...presetProfile("xbox"), deadzone: 0.5 })] }), 7).value).toBe(ACCOUNT_PROFILE);
  });
});

describe("override in the cache", () => {
  it("adds, replaces and removes one game's override", () => {
    const start = response({ games: [entry(8)] });
    const added = withGameProfile(start, 7, entry(7, presetProfile("dualsense")));
    expect(added?.games.map((item) => item.gameId)).toEqual([8, 7]);
    expect(gameProfileChoice(added, 7).value).toBe("preset:dualsense");
    const replaced = withGameProfile(added, 7, entry(7, { ...presetProfile("xbox"), deadzone: 0.4 }));
    expect(replaced?.games).toHaveLength(2);
    expect(gameProfileChoice(replaced, 7).value).toBe(CUSTOM_PROFILE);
    const removed = withGameProfile(replaced, 7, null);
    expect(removed?.games.map((item) => item.gameId)).toEqual([8]);
    expect(start.games).toHaveLength(1);
  });

  it("files a saved entry under the game it was saved for", () => {
    const saved = withGameProfile(response(), 7, entry(null));
    expect(saved?.games[0]?.gameId).toBe(7);
  });

  it("waits for the first answer before patching anything", () => {
    expect(withGameProfile(undefined, 7, entry(7))).toBeUndefined();
  });
});

describe("tuning", () => {
  const profile = presetProfile("xbox");

  it("moves one step on the grid", () => {
    expect(stepTuning(profile, "deadzone", 1).deadzone).toBe(0.2);
    expect(stepTuning(profile, "deadzone", -1).deadzone).toBe(0.16);
    expect(stepTuning(profile, "sensitivity", 1).sensitivity).toBe(1.1);
    expect(stepTuning(profile, "triggerThreshold", -1).triggerThreshold).toBe(0.3);
  });

  it("snaps an off-grid value before stepping and never leaves the range", () => {
    expect(stepTuning({ ...profile, deadzone: 0.173 }, "deadzone", 1).deadzone).toBe(0.2);
    expect(stepTuning({ ...profile, deadzone: 0 }, "deadzone", -1).deadzone).toBe(0);
    expect(stepTuning({ ...profile, curve: 3 }, "curve", 1).curve).toBe(TUNING_RANGES.curve.max);
  });

  it("does not change the profile it was given", () => {
    stepTuning(profile, "curve", 1);
    expect(profile.curve).toBe(1);
  });

  it("reports the position and the edges of a value", () => {
    expect(tuningProgress({ ...profile, deadzone: 0.45 }, "deadzone")).toBeCloseTo(0.5);
    expect(tuningAtEdge({ ...profile, deadzone: 0 }, "deadzone")).toEqual({ min: true, max: false });
    expect(tuningAtEdge({ ...profile, curve: 3 }, "curve")).toEqual({ min: false, max: true });
  });
});

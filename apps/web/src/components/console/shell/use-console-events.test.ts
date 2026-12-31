// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { installCuesFor } from "./use-console-events";

describe("install cues", () => {
  it("stays silent on the first sighting", () => {
    const { cues, next } = installCuesFor(null, "a:done|b:error|c:downloading");
    expect(cues).toEqual([]);
    expect(next.get("c")).toBe("downloading");
  });

  it("chimes once when a job finishes", () => {
    const first = installCuesFor(null, "a:downloading").next;
    const second = installCuesFor(first, "a:done");
    expect(second.cues).toEqual(["installComplete"]);
    expect(installCuesFor(second.next, "a:done").cues).toEqual([]);
  });

  it("plays the error cue for a job that was running, not for one that arrives failed", () => {
    const first = installCuesFor(null, "a:downloading").next;
    expect(installCuesFor(first, "a:error").cues).toEqual(["error"]);
    expect(installCuesFor(first, "a:downloading|z:error").cues).toEqual([]);
  });

  it("chimes for a job that appears already done (queued from another device)", () => {
    const first = installCuesFor(null, "a:downloading").next;
    expect(installCuesFor(first, "a:downloading|b:done").cues).toEqual(["installComplete"]);
  });

  it("reads job ids that contain a colon", () => {
    const { next } = installCuesFor(null, "job:1:paused");
    expect(next.get("job:1")).toBe("paused");
  });

  it("treats an empty witness as no jobs", () => {
    expect(installCuesFor(new Map([["a", "done"]]), "").next.size).toBe(0);
  });
});

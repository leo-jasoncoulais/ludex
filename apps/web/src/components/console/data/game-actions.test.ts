import { describe, expect, it } from "vitest";
import {
  canPauseJob,
  folderName,
  isActiveJob,
  jobProgress,
  primaryPlan,
  removalPlan,
  repairSummary,
  secondaryActions,
  verifySummary,
  type PrimaryPlanInput,
} from "./game-actions";
import { install, job } from "./game-test-fixtures";

const plan = (over: Partial<PrimaryPlanInput> & Pick<PrimaryPlanInput, "action">): PrimaryPlanInput => ({
  label: "Label",
  offline: false,
  installsAvailable: true,
  ...over,
});

describe("primary action", () => {
  it("plays an installed game and shows the version it runs", () => {
    const result = primaryPlan(plan({ action: { kind: "play", intent: "play", disabled: false }, label: "Play", installedVersion: "1.2" }));
    expect(result).toMatchObject({ label: "Play", detail: "v1.2", icon: "play", variant: "primary", disabled: false });
  });

  it("still plays with the server gone", () => {
    const result = primaryPlan(plan({ action: { kind: "play", intent: "play", disabled: false }, offline: true }));
    expect(result.disabled).toBe(false);
    const resume = primaryPlan(plan({ action: { kind: "resume", intent: "resume-session", disabled: false }, offline: true }));
    expect(resume).toMatchObject({ disabled: false, icon: "resume" });
  });

  it("shows what an install costs", () => {
    const result = primaryPlan(plan({ action: { kind: "install", intent: "install", disabled: false }, installBytes: 2 * 1024 ** 3 }));
    expect(result.icon).toBe("install");
    expect(result.detail).toMatch(/^2/);
    expect(primaryPlan(plan({ action: { kind: "install", intent: "download", disabled: false } })).icon).toBe("download");
  });

  it("refuses everything that needs the server while offline, and says why", () => {
    for (const intent of ["install", "download", "resume-install"] as const) {
      const result = primaryPlan(plan({ action: { kind: "install", intent, disabled: false }, offline: true }));
      expect(result.disabled).toBe(true);
      expect(result.reason).toContain("offline");
    }
  });

  it("explains a game that has no archive", () => {
    const result = primaryPlan(plan({ action: { kind: "install", intent: "install", disabled: true } }));
    expect(result).toMatchObject({ disabled: true });
    expect(result.reason).toContain("No archive");
  });

  it("turns into a quiet link to Downloads while a job runs", () => {
    const result = primaryPlan(plan({ action: { kind: "installing", intent: "open-downloads", disabled: false } }));
    expect(result).toMatchObject({ icon: "queue", variant: "secondary", detail: "Open Downloads", disabled: false });
  });
});

describe("install progress", () => {
  it("reports percent, bytes, speed and time left while downloading", () => {
    const progress = jobProgress(job({ bytesDone: 250, bytesTotal: 1000, speedBps: 50 }));
    expect(progress.value).toBe(0.25);
    expect(progress.tone).toBe("signal");
    expect(progress.facts[0]).toContain("25");
    expect(progress.facts).toHaveLength(4);
  });

  it("is indeterminate while queued or finalizing", () => {
    expect(jobProgress(job({ phase: "queued", bytesDone: 0 })).value).toBeNull();
    expect(jobProgress(job({ phase: "finalizing", bytesDone: 1000 })).value).toBeNull();
  });

  it("goes quiet when paused and red when it failed", () => {
    expect(jobProgress(job({ phase: "paused", speedBps: 0 })).tone).toBe("muted");
    expect(jobProgress(job({ phase: "error" })).tone).toBe("danger");
  });

  it("has no fraction without a total", () => {
    const progress = jobProgress(job({ bytesTotal: null }));
    expect(progress.value).toBeNull();
    // Speed is still worth showing; a percent or "x of y" would be invented.
    expect(progress.facts.some((fact) => fact.includes("%") || fact.includes(" of "))).toBe(false);
  });

  it("only pauses what can keep a checkpoint", () => {
    expect(canPauseJob(job())).toBe(true);
    expect(canPauseJob(job({ phase: "queued" }))).toBe(true);
    expect(canPauseJob(job({ stream: true, resumable: false }))).toBe(false);
    expect(canPauseJob(job({ stream: true, resumable: true }))).toBe(true);
    expect(canPauseJob(job({ phase: "extracting" }))).toBe(false);
  });

  it("knows a finished or failed job no longer owns the game", () => {
    expect(isActiveJob(job())).toBe(true);
    expect(isActiveJob(job({ phase: "paused" }))).toBe(true);
    expect(isActiveJob(job({ phase: "done" }))).toBe(false);
    expect(isActiveJob(job({ phase: "error" }))).toBe(false);
    expect(isActiveJob(undefined)).toBe(false);
  });
});

describe("secondary actions", () => {
  it("is just favourite and collection for a quiet game", () => {
    expect(secondaryActions({ update: false, running: false, primaryResumes: false })).toEqual(["favourite", "collection"]);
  });

  it("offers the update next to Play", () => {
    expect(secondaryActions({ update: true, running: false, primaryResumes: false })).toEqual(["update", "favourite", "collection"]);
  });

  it("offers Close game while it runs, and holds the update back", () => {
    expect(secondaryActions({ update: true, running: true, primaryResumes: false })).toEqual(["close", "favourite", "collection"]);
  });

  it("offers pause and cancel for a running download", () => {
    expect(secondaryActions({ update: false, running: false, job: job(), primaryResumes: false })).toEqual([
      "pauseInstall",
      "cancelInstall",
      "favourite",
      "collection",
    ]);
  });

  it("does not repeat Resume when the main button already resumes", () => {
    const paused = job({ phase: "paused" });
    expect(secondaryActions({ update: false, running: false, job: paused, primaryResumes: true })).toEqual(["cancelInstall", "favourite", "collection"]);
    expect(secondaryActions({ update: false, running: false, job: paused, primaryResumes: false })).toEqual([
      "resumeInstall",
      "cancelInstall",
      "favourite",
      "collection",
    ]);
  });

  it("ignores a job that already ended", () => {
    expect(secondaryActions({ update: false, running: false, job: job({ phase: "done" }), primaryResumes: false })).toEqual(["favourite", "collection"]);
  });
});

describe("removal", () => {
  it("uninstalls what Ludex installed and says how much is freed", () => {
    const result = removalPlan(install({ sizeBytes: 8 * 1024 ** 3 }), "Outer Wilds");
    expect(result).toMatchObject({ kind: "uninstall", label: "Uninstall", canDeleteFiles: false });
    expect(result.title).toBe("Uninstall Outer Wilds?");
    expect(result.message).toMatch(/^8/);
    expect(removalPlan(install({ source: "recomp" }), "X").kind).toBe("uninstall");
  });

  it("only drops the entry of a game another launcher owns", () => {
    const result = removalPlan(install({ source: "steam" }), "Outer Wilds");
    expect(result).toMatchObject({ kind: "launcher", label: "Remove from Ludex", canDeleteFiles: false });
  });

  it("unlinks a linked folder and can also delete it", () => {
    const result = removalPlan(install({ source: "adopted" }), "Outer Wilds");
    expect(result).toMatchObject({ kind: "unlink", label: "Remove from Ludex", canDeleteFiles: true });
  });

  it("takes the last segment of a path on either platform", () => {
    expect(folderName("/games/outer-wilds/")).toBe("outer-wilds");
    expect(folderName("D:\\Games\\Outer Wilds")).toBe("Outer Wilds");
  });
});

describe("file checks", () => {
  const report = { status: "ok" as const, filesChecked: 120, bytesChecked: 1024 ** 3, missing: [], corrupt: [], extra: [], message: null };

  it("reports a clean install", () => {
    expect(verifySummary(report)).toMatchObject({ tone: "success", repairable: false });
  });

  it("counts what is wrong and offers a repair for missing or damaged files", () => {
    const summary = verifySummary({ ...report, status: "issues", missing: [{ path: "a" }] as never, corrupt: [{ path: "b" }, { path: "c" }] as never });
    expect(summary).toMatchObject({ tone: "danger", repairable: true });
    expect(summary.description).toContain("1 missing file");
    expect(summary.description).toContain("2 damaged files");
  });

  it("does not offer a repair for extra files alone, or without a manifest", () => {
    expect(verifySummary({ ...report, status: "issues", extra: [{ path: "mod" }] as never }).repairable).toBe(false);
    expect(verifySummary({ ...report, status: "noManifest", message: "No manifest recorded." })).toMatchObject({
      tone: "default",
      repairable: false,
      description: "No manifest recorded.",
    });
  });

  it("sums up a repair", () => {
    expect(repairSummary({ repaired: ["a", "b"], failed: [], fallback: false, message: "" })).toMatchObject({ tone: "success", title: "Files repaired" });
    expect(repairSummary({ repaired: [], failed: [], fallback: false, message: "Nothing was damaged." })).toMatchObject({
      title: "Nothing to repair",
      description: "Nothing was damaged.",
    });
    expect(repairSummary({ repaired: [], failed: ["a"], fallback: false, message: "" }).tone).toBe("danger");
    expect(repairSummary({ repaired: [], failed: [], fallback: true, message: "Reinstall." })).toMatchObject({ tone: "default", description: "Reinstall." });
  });
});

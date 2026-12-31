import { describe, expect, it } from "vitest";
import type { InstallJob } from "@/lib/types";
import { job } from "./downloads-testing";
import { heroSlots, jobActions, moveActions, quickAction, type JobActionId, type PlanContext } from "./downloads-plan";

const ids = (list: { id: JobActionId }[]) => list.map((entry) => entry.id);

function queue(...jobs: InstallJob[]): PlanContext {
  return { scope: "queue", active: jobs, native: true };
}
const history: PlanContext = { scope: "history", active: [], native: true };

describe("jobActions: the queue", () => {
  const running = job("j1", "downloading", { queuePosition: 0 });
  const second = job("j2", "queued", { queuePosition: 1 });
  const third = job("j3", "queued", { queuePosition: 2 });
  const fourth = job("j4", "paused", { queuePosition: 3 });
  const context = queue(running, second, third, fourth);

  it("lets a running download pause and cancel, never move", () => {
    expect(ids(jobActions(running, context))).toEqual(["pause", "openGame", "cancel"]);
  });

  it("only moves a waiting job where it can go", () => {
    expect(ids(jobActions(second, context))).toEqual(["pause", "moveDown", "openGame", "cancel"]);
    // One place from the top, "up" already is "to the top".
    expect(ids(jobActions(third, context))).toEqual(["pause", "moveUp", "moveDown", "openGame", "cancel"]);
    expect(ids(jobActions(fourth, context))).toEqual(["resume", "moveTop", "moveUp", "openGame", "cancel"]);
  });

  it("resumes a paused job from its checkpoint without asking", () => {
    const resume = jobActions(fourth, context).find((entry) => entry.id === "resume");
    expect(resume).toEqual({ id: "resume", confirm: false, desktopOnly: false });
  });

  it("always asks before cancelling", () => {
    for (const entry of [running, second, fourth]) {
      expect(jobActions(entry, context).find((action) => action.id === "cancel")?.confirm).toBe(true);
    }
  });

  it("does not offer Pause on a stream that has no checkpoint to resume from", () => {
    const stream = job("j5", "downloading", { stream: true, resumable: false });
    expect(ids(jobActions(stream, queue(stream)))).toEqual(["openGame", "cancel"]);
    const perEntry = job("j6", "downloading", { stream: true, resumable: true });
    expect(ids(jobActions(perEntry, queue(perEntry)))).toContain("pause");
  });

  it("offers nothing but a way out while extracting or finalizing", () => {
    for (const phase of ["extracting", "finalizing"] as const) {
      const busy = job("j7", phase);
      expect(ids(jobActions(busy, queue(busy)))).toEqual(["openGame", "cancel"]);
    }
  });

  it("can pause the verification pass", () => {
    const verifying = job("j8", "verifying");
    expect(ids(jobActions(verifying, queue(verifying)))).toEqual(["pause", "openGame", "cancel"]);
  });

  it("offers Check again while a job waits for disk space", () => {
    const parked = job("j9", "waitingForSpace", { queuePosition: 1 });
    expect(ids(jobActions(parked, queue(running, parked)))).toEqual(["checkSpace", "openGame", "cancel"]);
  });

  it("offers Retry now only while a real timer is running", () => {
    const waiting = job("j10", "downloading", { reconnecting: true, nextRetryAt: "2030-01-01T00:00:00Z" });
    expect(ids(jobActions(waiting, queue(waiting)))[0]).toBe("retryNow");
    const offline = { ...waiting, waitingForNetwork: true };
    expect(ids(jobActions(offline, queue(offline)))).not.toContain("retryNow");
  });
});

describe("jobActions: the history", () => {
  it("only removes and revisits a finished install", () => {
    const done = job("h1", "done", { installPath: "/games/one" });
    expect(ids(jobActions(done, history))).toEqual(["openGame", "openFolder", "remove"]);
    expect(jobActions(done, history).find((entry) => entry.id === "remove")?.confirm).toBe(false);
  });

  it("resumes a failed job that kept a checkpoint", () => {
    const failed = job("h2", "error", { resumable: true });
    expect(ids(jobActions(failed, history))).toEqual(["resume", "openGame", "remove"]);
  });

  it("restarts, with a confirmation, a failed job that kept nothing", () => {
    const failed = job("h3", "interrupted");
    const plan = jobActions(failed, history);
    expect(ids(plan)).toEqual(["restart", "openGame", "remove"]);
    expect(plan[0].confirm).toBe(true);
  });

  it("offers the archive transport to a failed stream", () => {
    const stream = job("h4", "error", { stream: true });
    expect(ids(jobActions(stream, history))).toEqual(["restart", "retryAsDownload", "openGame", "remove"]);
  });

  it("asks before removing a row that could still be retried", () => {
    for (const phase of ["error", "interrupted"] as const) {
      expect(jobActions(job("h5", phase), history).at(-1)).toMatchObject({ id: "remove", confirm: true });
    }
    expect(jobActions(job("h6", "cancelled"), history).at(-1)).toMatchObject({ id: "remove", confirm: false });
  });

  it("keeps Open folder visible but marks it desktop-only in a browser", () => {
    const done = job("h7", "done", { installPath: "/games/seven" });
    const plan = jobActions(done, { ...history, native: false });
    expect(plan.find((entry) => entry.id === "openFolder")).toEqual({ id: "openFolder", confirm: false, desktopOnly: true });
  });
});

describe("shortcuts and hero buttons", () => {
  it("X pauses what runs and restarts what stopped", () => {
    const running = job("j1", "downloading");
    expect(quickAction(jobActions(running, queue(running)))?.id).toBe("pause");
    const paused = job("j2", "paused");
    expect(quickAction(jobActions(paused, queue(paused)))?.id).toBe("resume");
    expect(quickAction(jobActions(job("h1", "error"), history))?.id).toBe("restart");
    expect(quickAction(jobActions(job("h2", "done"), history))).toBeNull();
  });

  it("the triggers only move a job that can move", () => {
    const first = job("j1", "queued", { queuePosition: 0 });
    const last = job("j2", "queued", { queuePosition: 1 });
    const context = queue(first, last);
    expect(moveActions(jobActions(first, context))).toMatchObject({ up: null, down: { id: "moveDown" } });
    expect(moveActions(jobActions(last, context))).toMatchObject({ up: { id: "moveUp" }, down: null });
    const running = job("j3", "downloading");
    expect(moveActions(jobActions(running, queue(running)))).toEqual({ up: null, down: null });
  });

  it("the hero shows the transfer controls, the game page, and cancel last", () => {
    const running = job("j1", "downloading");
    expect(heroSlots(jobActions(running, queue(running))).map((slot) => slot.slot)).toEqual(["toggle", "openGame", "cancel"]);
    const busy = job("j2", "extracting");
    expect(heroSlots(jobActions(busy, queue(busy))).map((slot) => slot.slot)).toEqual(["openGame", "cancel"]);
  });

  it("keeps Pause and Resume in one slot so the ring survives the switch", () => {
    const running = job("j1", "downloading");
    const paused = job("j1", "paused");
    const before = heroSlots(jobActions(running, queue(running)));
    const after = heroSlots(jobActions(paused, queue(paused)));
    expect(before[0]).toMatchObject({ slot: "toggle", action: { id: "pause" } });
    expect(after[0]).toMatchObject({ slot: "toggle", action: { id: "resume" } });
  });

  it("puts what does not fit behind More, and only then", () => {
    const paused = job("j1", "paused", { queuePosition: 0 });
    const other = job("j2", "queued", { queuePosition: 1 });
    const slots = heroSlots(jobActions(paused, queue(paused, other)));
    expect(slots.map((slot) => slot.slot)).toEqual(["toggle", "openGame", "more", "cancel"]);
    const parked = job("j3", "waitingForSpace");
    expect(heroSlots(jobActions(parked, queue(parked))).map((slot) => slot.slot)).toEqual(["checkSpace", "openGame", "cancel"]);
  });
});

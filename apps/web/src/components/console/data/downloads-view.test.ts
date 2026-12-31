import { describe, expect, it } from "vitest";
import type { JobMeter } from "@/lib/eta";
import { job } from "./downloads-testing";
import { actionLabel, jobSheetMessage, jobView, queueFacts } from "./downloads-view";

const GB = 1024 ** 3;

function meter(over: Partial<JobMeter> = {}): JobMeter {
  return {
    jobId: "j1",
    phase: "downloading",
    phaseStartedAt: 0,
    samples: [],
    speedBps: 20 * 1024 ** 2,
    etaSeconds: 125,
    etaAt: 0,
    estimating: false,
    elapsedMs: 30_000,
    ...over,
  };
}

describe("jobView", () => {
  it("shows bytes, smoothed speed and the gated ETA of a moving download", () => {
    const view = jobView(job("j1", "downloading", { bytesDone: 5 * GB, bytesTotal: 10 * GB, speedBps: 1 }), {
      scope: "queue",
      meter: meter(),
    });
    expect(view.state).toBe("Downloading");
    expect(view.tone).toBe("signal");
    expect(view.percent).toBe("50%");
    expect(view.meter).toBe(true);
    expect(view.meterValue).toBe(0.5);
    expect(view.facts).toHaveLength(3);
    expect(view.facts[1]).toContain("20");
    expect(view.facts[2]).toBe("2m 05s left");
  });

  it("says Estimating until the sampler has a rate", () => {
    const view = jobView(job("j1", "downloading", { bytesDone: GB, bytesTotal: 10 * GB }), { scope: "queue" });
    expect(view.facts).toContain("Estimating…");
  });

  it("draws an indeterminate bar and no percentage before the first byte", () => {
    const view = jobView(job("j1", "downloading", { bytesDone: 0, bytesTotal: 10 * GB }), { scope: "queue" });
    expect(view.facts[0]).toBe("Starting");
    expect(view.percent).toBeNull();
    expect(view.meter).toBe(true);
    expect(view.meterValue).toBeNull();
  });

  it("never shows a frozen 100 % while the archive is verified", () => {
    const view = jobView(job("j1", "verifying", { bytesDone: 10 * GB, bytesTotal: 10 * GB, speedBps: 999 }), {
      scope: "queue",
      meter: meter({ phase: "verifying", speedBps: 0, etaSeconds: null }),
    });
    expect(view.percent).toBeNull();
    expect(view.meterValue).toBeNull();
    expect(view.facts[0]).toContain("Verifying archive");
    expect(view.facts.join(" ")).not.toContain("left");
  });

  it("explains a job parked on disk space and draws no bar", () => {
    const view = jobView(
      job("j1", "waitingForSpace", {
        message: "Waiting for disk space on /games",
        space: { volume: "/games", neededBytes: 9 * GB, freeBytes: 4 * GB, reservedBytes: 2 * GB, availableBytes: 2 * GB, ok: false },
      }),
      { scope: "queue" },
    );
    expect(view.tone).toBe("warn");
    expect(view.meter).toBe(false);
    expect(view.notes).toHaveLength(1);
    expect(view.notes[0].text).toContain("/games");
  });

  it("counts down to the next retry and hides the stale speed", () => {
    const view = jobView(
      job("j1", "downloading", { bytesDone: GB, bytesTotal: 4 * GB, reconnecting: true, attempt: 3, nextRetryAt: "x", speedBps: 5_000_000 }),
      { scope: "queue", meter: meter(), retryIn: 12 },
    );
    expect(view.notes[0]).toEqual({ tone: "warn", text: "Retrying in 12 s, attempt 3" });
    expect(view.facts).toHaveLength(1);
  });

  it("says the job waits for the network when the OS is offline", () => {
    const view = jobView(job("j1", "downloading", { bytesDone: GB, reconnecting: true, waitingForNetwork: true }), { scope: "queue" });
    expect(view.notes[0].text).toBe("Waiting for the network");
  });

  it("keeps a queued job quiet: its size and its routine message only", () => {
    const view = jobView(job("j1", "queued", { bytesTotal: 2 * GB, message: "Queued" }), { scope: "queue" });
    expect(view.tone).toBe("muted");
    expect(view.facts).toHaveLength(1);
    expect(view.notes).toEqual([]);
  });

  it("gives a job still in line no percentage and no bar", () => {
    const view = jobView(job("j1", "queued", { bytesTotal: 2 * GB }), { scope: "queue" });
    expect(view.percent).toBeNull();
    expect(view.meter).toBe(false);
    const resumed = jobView(job("j2", "queued", { bytesDone: GB, bytesTotal: 2 * GB }), { scope: "queue" });
    expect(resumed.percent).toBe("50%");
    expect(resumed.meter).toBe(true);
  });

  it("shows a job cancelled before its first byte as its size alone", () => {
    const view = jobView(job("h1", "cancelled", { bytesDone: 0, bytesTotal: 2 * GB, message: "Cancelled" }), { scope: "history" });
    expect(view.facts).toHaveLength(1);
    expect(view.facts[0]).not.toContain(" of ");
    expect(view.notes).toEqual([]);
    expect(view.percent).toBeNull();
    expect(view.meter).toBe(false);
  });

  it("times the unpacking instead of reading its counters as bytes", () => {
    const started = jobView(job("j1", "extracting", { bytesDone: 0, bytesTotal: 4 * GB, message: "Extracting archive" }), {
      scope: "queue",
      meter: meter({ phase: "extracting", elapsedMs: 42_000 }),
    });
    expect(started.facts).toEqual(["Extracting for 42s"]);
    expect(started.percent).toBeNull();
    expect(started.meter).toBe(true);
    expect(started.meterValue).toBeNull();

    // The desktop reports entries when the archive has no byte total.
    const counting = jobView(job("j1", "extracting", { bytesDone: 30, bytesTotal: 120 }), {
      scope: "queue",
      meter: meter({ phase: "extracting", elapsedMs: 42_000 }),
    });
    expect(counting.facts).toEqual(["Extracting for 42s"]);
    expect(counting.percent).toBe("25%");
    expect(counting.meterValue).toBe(0.25);
  });

  it("shows a failed job's real message and how far it got", () => {
    const view = jobView(job("h1", "error", { bytesDone: GB, bytesTotal: 4 * GB, message: "Disk full" }), { scope: "history" });
    expect(view.state).toBe("Failed");
    expect(view.tone).toBe("danger");
    expect(view.percent).toBe("25%");
    expect(view.meter).toBe(true);
    expect(view.notes[0]).toEqual({ tone: "danger", text: "Disk full" });
  });

  it("only promises that resume keeps the bytes when a checkpoint exists", () => {
    const kept = jobView(job("h1", "interrupted", { resumable: true, bytesDone: GB }), { scope: "history" });
    expect(kept.notes.map((note) => note.text)).toContain("resume keeps the bytes already received");
    const lost = jobView(job("h2", "interrupted", { bytesDone: GB }), { scope: "history" });
    expect(lost.notes).toEqual([]);
  });

  it("shows a finished install as its size, without a bar", () => {
    const view = jobView(job("h1", "done", { bytesDone: 3 * GB, bytesTotal: 3 * GB }), { scope: "history" });
    expect(view.state).toBe("Installed");
    expect(view.tone).toBe("ok");
    expect(view.meter).toBe(false);
    expect(view.percent).toBeNull();
    expect(view.facts).toHaveLength(1);
  });
});

describe("labels", () => {
  it("names a stream restart for what it is", () => {
    expect(actionLabel({ id: "restart" }, { stream: true })).toBe("Restart stream");
    expect(actionLabel({ id: "restart" }, { stream: false })).toBe("Restart");
  });

  it("puts the digest proof in the sheet", () => {
    const done = job("h1", "done", { verifiedSha256: "ab".repeat(32) });
    expect(jobSheetMessage(done, jobView(done, { scope: "history" }))).toContain("SHA-256 abababababababab");
  });
});

describe("queueFacts", () => {
  it("is empty when nothing is active", () => {
    expect(queueFacts({ activeCount: 0, percent: null, speedBps: 0, eta: null, phase: null })).toEqual([]);
  });

  it("gives the count, the overall percentage, the rate and the time left", () => {
    const facts = queueFacts({ activeCount: 3, percent: 41.6, speedBps: 10 * 1024 ** 2, eta: "12m 00s", phase: "downloading" });
    expect(facts[0]).toBe("3 active");
    expect(facts[1]).toBe("42% overall");
    expect(facts).toHaveLength(4);
    expect(facts[3]).toBe("12m 00s left");
  });

  it("narrates the disk phase when no download is moving", () => {
    expect(queueFacts({ activeCount: 1, percent: null, speedBps: 0, eta: null, phase: "extracting" })).toEqual(["1 active", "Extracting…"]);
  });
});

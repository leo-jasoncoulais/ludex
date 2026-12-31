import { describe, expect, it } from "vitest";
import { cloudSummary, restorePointSource, snapshotDetail } from "./game-saves";

type Status = Parameters<typeof cloudSummary>[0];

const status = (over: Partial<Status> = {}): Status =>
  ({
    serverConfigured: true,
    authRequired: false,
    toggle: { enabled: true, reason: "on" },
    conflict: null,
    pending: { pending: false, attempts: 0, nextAttemptAt: null, error: null },
    paths: [{ path: "/saves" }],
    localFiles: 3,
    localBytes: 2 * 1024 ** 2,
    lastUploadAt: null,
    ...over,
  }) as Status;

describe("cloud save summary", () => {
  it("says what is protected when everything works", () => {
    expect(cloudSummary(status())).toContain("3 save files");
    expect(cloudSummary(status({ localFiles: 1 }))).toContain("1 save file ");
    expect(cloudSummary(status({ lastUploadAt: "2026-01-01T00:00:00Z" }))).toContain("Last upload");
  });

  it("puts what stops the backup first", () => {
    expect(cloudSummary(status({ serverConfigured: false, conflict: {} as never }))).toContain("No server");
    expect(cloudSummary(status({ authRequired: true }))).toContain("Sign in");
    expect(cloudSummary(status({ conflict: {} as never, toggle: { enabled: false, reason: "game_off" } }))).toContain("Choose which one");
  });

  it("reports a waiting or failed upload", () => {
    expect(cloudSummary(status({ pending: { pending: true, attempts: 1, nextAttemptAt: null, error: null } }))).toContain("waiting");
    expect(cloudSummary(status({ pending: { pending: true, attempts: 2, nextAttemptAt: null, error: "timeout" } }))).toContain("timeout");
  });

  it("tells a per-game switch from the global one", () => {
    expect(cloudSummary(status({ toggle: { enabled: false, reason: "game_off" } }))).toContain("for this game");
    expect(cloudSummary(status({ toggle: { enabled: false, reason: "global_off" } }))).toContain("desktop settings");
  });

  it("admits when the save folder is not known yet", () => {
    expect(cloudSummary(status({ paths: [] }))).toContain("not found");
  });
});

describe("save rows", () => {
  it("names where a restore point came from", () => {
    expect(restorePointSource("session")).toBe("After a session");
    expect(restorePointSource("manual")).toBe("Created by you");
    expect(restorePointSource("pre_restore")).toBe("Before a restore");
    expect(restorePointSource("import")).toBe("import");
  });

  it("describes a snapshot on one line", () => {
    const line = snapshotDetail({ createdAt: "2026-03-03T10:00:00Z", size: 1024 ** 2, source: "auto", deviceId: "a1b2c3d4e5f6", pinned: true });
    expect(line.split(" · ")).toHaveLength(5);
    expect(line).toContain("Automatic");
    expect(line).toContain("a1b2c3d4");
    expect(line).not.toContain("a1b2c3d4e");
    expect(line).toContain("Pinned");
    expect(snapshotDetail({ createdAt: "2026-03-03T10:00:00Z", size: 1, source: "manual", deviceId: null, pinned: false }).split(" · ")).toHaveLength(3);
  });
});

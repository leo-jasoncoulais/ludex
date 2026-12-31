import { describe, expect, it } from "vitest";
import type { LocationStatus, StorageSuggestions } from "@/lib/types";
import {
  FREE_SPACE_RESERVE,
  SUGGESTED_LOCATION_ID,
  installLocations,
  installRequest,
  installableVersions,
  isRollback,
  locationFree,
  spacePlan,
  spaceShare,
  suggestedLocation,
  transportPlan,
} from "./game-install";
import { detail, install, version } from "./game-test-fixtures";

const GIB = 1024 ** 3;

function location(id: string, over: Partial<LocationStatus> = {}): LocationStatus {
  return {
    id,
    label: id.toUpperCase(),
    path: `/mnt/${id}`,
    kind: "install",
    default: false,
    exists: true,
    writable: true,
    freeBytes: 500 * GIB,
    totalBytes: 1000 * GIB,
    note: null,
    ...over,
  } as LocationStatus;
}

function detected(over: Partial<StorageSuggestions> = {}): StorageSuggestions {
  return {
    suggestions: [
      { path: "/mnt/big", label: "big", volume: "big", kind: "fixed", exists: true, writable: true, freeBytes: 900 * GIB, totalBytes: 1000 * GIB, recommended: true, current: false, fallback: false, nearlyFull: false, note: null },
    ],
    recommendedPath: "/mnt/big",
    currentPath: "/home/me/Games",
    currentIsFallback: true,
    needsChoice: true,
    platform: "linux",
    ...over,
  };
}

describe("install locations", () => {
  it("splits install and download folders and preselects the default", () => {
    const result = installLocations([location("a"), location("b", { default: true }), location("dl", { kind: "download" }), location("tmp", { kind: "temp" })]);
    expect(result.install.map((entry) => entry.id)).toEqual(["a", "b"]);
    expect(result.download.map((entry) => entry.id)).toEqual(["dl", "tmp"]);
    expect(result.defaultInstallId).toBe("b");
  });

  it("falls back to the first folder, then to nothing", () => {
    expect(installLocations([location("a"), location("b")]).defaultInstallId).toBe("a");
    expect(installLocations(null)).toEqual({ install: [], download: [], defaultInstallId: "" });
  });

  it("offers the detected drive first when the player never chose a root", () => {
    const result = installLocations([location("a", { default: true })], detected());
    expect(result.install[0]).toMatchObject({ id: SUGGESTED_LOCATION_ID, path: "/mnt/big", freeBytes: 900 * GIB });
    expect(result.defaultInstallId).toBe(SUGGESTED_LOCATION_ID);
  });

  it("does not suggest a drive that is already a location, or once a root is chosen", () => {
    expect(suggestedLocation(detected(), [location("big")])).toBeNull();
    expect(suggestedLocation(detected({ needsChoice: false }), [])).toBeNull();
    expect(suggestedLocation(detected({ recommendedPath: null }), [])).toBeNull();
    expect(suggestedLocation(null, [])).toBeNull();
  });

  it("words the free space of a folder", () => {
    expect(locationFree(location("a", { freeBytes: 2 * GIB }))).toMatch(/^2.* free$/);
    expect(locationFree(location("a", { freeBytes: null, note: "Not mounted" }))).toBe("Not mounted");
    expect(locationFree(null)).toBe("—");
  });
});

describe("space", () => {
  const ten = version(1, { size: 10 * GIB });

  it("lets an install start when the volume holds the peak", () => {
    const plan = spacePlan({ version: ten, install: location("a"), download: null, transport: "archive" });
    expect(plan.blockedReason).toBeNull();
    expect(plan.archiveOnInstallVolume).toBe(true);
    expect(plan.requiredBytes).toBeGreaterThan(20 * GIB);
    expect(plan.freeBytes).toBe(500 * GIB);
  });

  it("refuses an install volume that is too small, with the numbers", () => {
    const plan = spacePlan({ version: ten, install: location("a", { freeBytes: 12 * GIB }), download: null, transport: "archive" });
    expect(plan.blockedReason).toContain("Not enough free space on A");
  });

  it("needs less on the install volume when the archive goes elsewhere", () => {
    const same = spacePlan({ version: ten, install: location("a"), download: null, transport: "archive" });
    const split = spacePlan({ version: ten, install: location("a"), download: location("dl", { kind: "download" }), transport: "archive" });
    expect(split.archiveOnInstallVolume).toBe(false);
    expect(split.requiredBytes).toBeLessThan(same.requiredBytes);
  });

  it("refuses a download folder too small for the archive, but not for a stream", () => {
    const small = location("dl", { kind: "download", freeBytes: 10 * GIB + FREE_SPACE_RESERVE - 1 });
    expect(spacePlan({ version: ten, install: location("a"), download: small, transport: "archive" }).blockedReason).toContain("download location DL");
    expect(spacePlan({ version: ten, install: location("a"), download: small, transport: "stream" }).blockedReason).toBeNull();
    expect(spacePlan({ version: ten, install: location("a"), download: small, transport: "files" }).blockedReason).toBeNull();
  });

  it("ignores the download folder when archives are staged on the install volume", () => {
    const small = location("dl", { kind: "download", freeBytes: GIB });
    const plan = spacePlan({ version: ten, install: location("a"), download: small, transport: "archive", stagingOnInstall: true });
    expect(plan.blockedReason).toBeNull();
    expect(plan.archiveOnInstallVolume).toBe(true);
  });

  it("refuses a folder that cannot be written", () => {
    const plan = spacePlan({ version: ten, install: location("a", { writable: false }), download: null, transport: "archive" });
    expect(plan.blockedReason).toBe("The install location is not writable.");
  });

  it("does not block when the probe has no answer (browser demo)", () => {
    const plan = spacePlan({ version: ten, install: null, download: null, transport: "automatic" });
    expect(plan.blockedReason).toBeNull();
    expect(plan.freeBytes).toBeNull();
    expect(spaceShare(plan)).toBeNull();
  });

  it("measures the share of the free space an install takes", () => {
    expect(spaceShare({ requiredBytes: 50, freeBytes: 200 })).toBe(0.25);
    expect(spaceShare({ requiredBytes: 500, freeBytes: 200 })).toBe(1);
    expect(spaceShare({ requiredBytes: 500, freeBytes: 0 })).toBe(1);
  });
});

describe("transport", () => {
  it("streams a ZIP when asked", () => {
    const plan = transportPlan(version(1, { archiveFormat: "zip" }), "stream");
    expect(plan).toMatchObject({ choice: "stream", transport: "stream", streamAvailable: true, streamReason: null });
  });

  it("falls back to Automatic when a stream is refused, and says why", () => {
    const rar = transportPlan(version(1, { archiveFormat: "rar" }), "stream");
    expect(rar.choice).toBe("automatic");
    expect(rar.streamAvailable).toBe(false);
    expect(rar.streamReason).toContain("ZIP");
    const off = transportPlan(version(1), "stream", { streamInstall: false });
    expect(off.streamReason).toContain("Settings");
  });

  it("keeps an explicit archive download", () => {
    expect(transportPlan(version(1), "archive")).toMatchObject({ choice: "archive", transport: "archive" });
  });
});

describe("versions", () => {
  it("only installs versions whose archive is there", () => {
    const game = detail({ versions: [version(3), version(2, { missing: true }), version(1, { rootUnavailable: true } as never)] });
    expect(installableVersions(game).map((entry) => entry.id)).toEqual([3]);
  });

  it("calls installing an older version than the installed one a rollback", () => {
    const versions = [version(2, { releaseDate: "2025-01-01T00:00:00Z" }), version(1, { releaseDate: "2024-01-01T00:00:00Z" })];
    expect(isRollback(versions[1]!, install({ versionId: 2 }), versions)).toBe(true);
    expect(isRollback(versions[0]!, install({ versionId: 1 }), versions)).toBe(false);
    expect(isRollback(versions[1]!, null, versions)).toBe(false);
  });
});

describe("install request", () => {
  const game = detail();
  const target = version(2, { size: 5 * GIB });

  it("names a saved location by id", () => {
    const request = installRequest({ game, version: target, installLocationId: "a", downloadLocationId: "dl", choice: "automatic" });
    expect(request).toMatchObject({
      gameId: 7,
      versionId: 2,
      title: "Outer Wilds",
      version: "1.2",
      executable: "OuterWilds.exe",
      locationId: "a",
      installDir: undefined,
      downloadLocationId: "dl",
      expectedBytes: 5 * GIB,
      stream: undefined,
    });
  });

  it("passes the detected drive as a path, never as an id", () => {
    const request = installRequest({ game, version: target, installLocationId: SUGGESTED_LOCATION_ID, suggestedPath: "/mnt/big", downloadLocationId: "", choice: "stream" });
    expect(request.installDir).toBe("/mnt/big");
    expect(request.locationId).toBeUndefined();
    expect(request.downloadLocationId).toBeUndefined();
    expect(request.stream).toBe(true);
  });

  it("leaves everything to the defaults in the browser demo", () => {
    const request = installRequest({ game, version: target, installLocationId: "", downloadLocationId: "", choice: "archive" });
    expect(request.locationId).toBeUndefined();
    expect(request.installDir).toBeUndefined();
    expect(request.stream).toBe(false);
  });
});

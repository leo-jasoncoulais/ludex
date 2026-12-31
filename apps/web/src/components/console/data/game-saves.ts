import { shortDeviceId } from "@/lib/cloud-saves";
import { formatBytes, formatDate, formatRelative } from "@/lib/format";
import { t, tn } from "@/lib/i18n";
import type { CloudSaveStatus, SaveSnapshot } from "@/lib/types";

/* --------------------------------------------------------------------------
   Saves, in words. One sentence for the state of the automatic backup and one
   line per snapshot, shared by the rows and by the dialogs that confirm them.
   -------------------------------------------------------------------------- */

type CloudSummaryInput = Pick<
  CloudSaveStatus,
  "serverConfigured" | "authRequired" | "toggle" | "conflict" | "pending" | "paths" | "localFiles" | "localBytes" | "lastUploadAt"
>;

/**
 * The state of the automatic backup, worst news first: what stops it, what is
 * waiting, then what it protects.
 */
export function cloudSummary(status: CloudSummaryInput): string {
  if (!status.serverConfigured) return t("No server is configured on this device, so saves stay local.");
  if (status.authRequired) return t("Sign in again on this device to back up saves.");
  if (status.conflict) return t("The save changed on this device and on the server. Choose which one to keep.");
  if (status.pending.pending) {
    return status.pending.error
      ? t("The last upload failed and will be retried: {error}", { error: status.pending.error })
      : t("An upload is waiting for the server.");
  }
  if (!status.toggle.enabled) {
    return status.toggle.reason === "game_off"
      ? t("Automatic backup is off for this game.")
      : t("Automatic backup is off in the desktop settings.");
  }
  if (status.paths.length === 0) return t("Ludex has not found where this game keeps its saves yet. Play a session and it will look again.");
  const files = tn(status.localFiles, "1 save file", "{count} save files");
  const size = formatBytes(status.localBytes);
  return status.lastUploadAt
    ? t("{files} ({size}) backed up after each session. Last upload {when}.", { files, size, when: formatRelative(status.lastUploadAt) })
    : t("{files} ({size}) will be backed up after the next session.", { files, size });
}

/** Where a restore point came from. */
export function restorePointSource(source: string): string {
  switch (source) {
    case "session":
      return t("After a session");
    case "manual":
      return t("Created by you");
    case "pre_restore":
      return t("Before a restore");
    default:
      return source;
  }
}

/** "3 Mar 2026 · 12.4 MiB · Automatic · a1b2c3d4". */
export function snapshotDetail(snapshot: Pick<SaveSnapshot, "createdAt" | "size" | "source" | "deviceId" | "pinned">): string {
  const parts = [
    formatDate(snapshot.createdAt),
    formatBytes(snapshot.size),
    snapshot.source === "auto" ? t("Automatic") : t("Manual"),
    snapshot.deviceId ? shortDeviceId(snapshot.deviceId) : null,
    snapshot.pinned ? t("Pinned") : null,
  ];
  return parts.filter(Boolean).join(" · ");
}

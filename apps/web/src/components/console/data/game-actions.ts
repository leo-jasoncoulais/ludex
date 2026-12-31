import { formatBytes, formatEta, formatPercent, formatSpeed, installPhaseLabel } from "@/lib/format";
import { t, tn } from "@/lib/i18n";
import type { InstallAction } from "@/lib/install-action";
import { isVerifyingJob } from "@/lib/install-phase";
import type { InstalledGame, InstallJob, RepairReport, VerifyReport } from "@/lib/types";

/* --------------------------------------------------------------------------
   Game page, the action side.

   `lib/install-action.ts` decides WHAT the main button does; this module
   decides how the Console presents it and which secondary actions sit next to
   it. Pure, so the whole matrix is tested without a pad or a server.
   -------------------------------------------------------------------------- */

export type PrimaryIcon = "play" | "resume" | "install" | "download" | "queue";

export interface PrimaryPlan {
  label: string;
  /** Second line of the button: a version, a size, a percent. */
  detail: string | null;
  icon: PrimaryIcon;
  variant: "primary" | "secondary";
  disabled: boolean;
  /** Told to the player when the disabled button is pressed. */
  reason: string | null;
}

export interface PrimaryPlanInput {
  action: Pick<InstallAction, "kind" | "intent" | "disabled">;
  /** Translated copy from `useInstallAction`. */
  label: string;
  /** The server cannot be reached. */
  offline: boolean;
  /** Size of the version an install would fetch. */
  installBytes?: number | null;
  /** Version this device runs, for the Play button. */
  installedVersion?: string | null;
  /** Installs need the desktop app or the demo job manager. */
  installsAvailable: boolean;
}

/**
 * The one button the page opens on. Play and Resume never depend on the
 * network; everything that needs the server is refused offline with a reason
 * instead of failing after the press.
 */
export function primaryPlan(input: PrimaryPlanInput): PrimaryPlan {
  const { action } = input;
  const playable = action.kind === "play" || action.kind === "resume";
  const needsServer = action.intent === "install" || action.intent === "download" || action.intent === "resume-install";

  let disabled = false;
  let reason: string | null = null;
  if (action.disabled && !playable) {
    disabled = true;
    reason = t("No archive is available for this game on the server.");
  } else if (needsServer && input.offline) {
    disabled = true;
    reason = t("This device is offline. Installed games still play.");
  }

  const icon: PrimaryIcon =
    action.kind === "resume"
      ? "resume"
      : action.kind === "play"
        ? "play"
        : action.intent === "open-downloads"
          ? "queue"
          : action.intent === "download"
            ? "download"
            : "install";

  let detail: string | null = null;
  if (action.kind === "play" && input.installedVersion) detail = `v${input.installedVersion}`;
  else if ((action.intent === "install" || action.intent === "download") && input.installBytes) detail = formatBytes(input.installBytes);
  else if (action.intent === "open-downloads") detail = t("Open Downloads");

  return {
    label: input.label,
    detail,
    icon,
    variant: action.intent === "open-downloads" ? "secondary" : "primary",
    disabled,
    reason,
  };
}

/* ------------------------------ install progress --------------------------- */

export interface JobProgress {
  /** 0–1, or `null` while the phase has no meaningful fraction. */
  value: number | null;
  phase: string;
  /** "42% · 12.4 MB/s · 5 min left", already joined. */
  facts: string[];
  tone: "signal" | "muted" | "danger";
}

/**
 * The live line under the title while a job owns the game. A verifying or
 * finalizing job is indeterminate: its bytes are complete and a full bar would
 * look frozen (the desktop dialog draws it the same way).
 */
export function jobProgress(job: InstallJob): JobProgress {
  const indeterminate = isVerifyingJob(job) || job.phase === "finalizing" || job.phase === "queued" || job.phase === "waitingForSpace";
  const fraction = job.bytesTotal ? Math.min(1, job.bytesDone / job.bytesTotal) : null;
  const facts: string[] = [];
  if (fraction !== null && !indeterminate) facts.push(formatPercent(fraction * 100));
  if (job.bytesTotal) facts.push(t("{done} of {total}", { done: formatBytes(job.bytesDone), total: formatBytes(job.bytesTotal) }));
  if (job.phase === "downloading" && job.speedBps > 0) {
    facts.push(formatSpeed(job.speedBps));
    const eta = formatEta(job.bytesDone, job.bytesTotal, job.speedBps);
    if (eta) facts.push(t("{duration} left", { duration: eta }));
  }
  if (job.reconnecting) facts.push(t("Reconnecting"));
  return {
    value: indeterminate ? null : fraction,
    phase: installPhaseLabel(job.phase),
    facts,
    tone: job.phase === "paused" ? "muted" : job.phase === "error" || job.phase === "interrupted" ? "danger" : "signal",
  };
}

/** Pausing keeps a checkpoint only for archives and resumable streams. */
export function canPauseJob(job: InstallJob): boolean {
  const pausablePhase = job.phase === "queued" || job.phase === "downloading" || isVerifyingJob(job);
  return pausablePhase && (job.stream !== true || job.resumable);
}

export function canResumeJob(job: InstallJob): boolean {
  return job.phase === "paused";
}

export function isActiveJob(job: InstallJob | undefined): job is InstallJob {
  if (!job) return false;
  return !["done", "cancelled", "error", "interrupted"].includes(job.phase);
}

/* ---------------------------- secondary actions ---------------------------- */

export type SecondaryActionId = "update" | "close" | "pauseInstall" | "resumeInstall" | "cancelInstall" | "favourite" | "collection";

export interface SecondaryInput {
  /** `InstallAction.update`: installed, newer version, no job running. */
  update: boolean;
  running: boolean;
  job?: InstallJob;
  /** The primary button already resumes the paused job. */
  primaryResumes: boolean;
}

/**
 * What sits next to the main button, in order. State-dependent actions come
 * first so the stable ones (favourite, collection) never jump under the ring.
 */
export function secondaryActions(input: SecondaryInput): SecondaryActionId[] {
  const ids: SecondaryActionId[] = [];
  if (input.running) ids.push("close");
  if (input.update && !input.running) ids.push("update");
  if (isActiveJob(input.job)) {
    if (canPauseJob(input.job)) ids.push("pauseInstall");
    else if (canResumeJob(input.job) && !input.primaryResumes) ids.push("resumeInstall");
    ids.push("cancelInstall");
  }
  ids.push("favourite", "collection");
  return ids;
}

/* --------------------------------- uninstall ------------------------------- */

export type RemovalKind =
  /** Ludex installed it: the files go. */
  | "uninstall"
  /** Another launcher owns the files: only the entry goes. */
  | "launcher"
  /** A linked folder: the entry goes, the folder stays. */
  | "unlink";

export interface RemovalPlan {
  kind: RemovalKind;
  /** Row label. */
  label: string;
  title: string;
  message: string;
  confirmLabel: string;
  /** A linked folder can also be deleted for good, behind a typed check. */
  canDeleteFiles: boolean;
}

/** The desktop's three removal paths, worded for a confirm dialog. */
export function removalPlan(installed: Pick<InstalledGame, "source" | "sizeBytes">, title: string): RemovalPlan {
  if (installed.source === "adopted") {
    return {
      kind: "unlink",
      label: t("Remove from Ludex"),
      title: t("Remove {title} from Ludex?", { title }),
      message: t("The game leaves this device's list. Its folder and files stay where they are."),
      confirmLabel: t("Remove from Ludex"),
      canDeleteFiles: true,
    };
  }
  if (installed.source && installed.source !== "ludex" && installed.source !== "recomp") {
    return {
      kind: "launcher",
      label: t("Remove from Ludex"),
      title: t("Remove {title} from Ludex?", { title }),
      message: t("The launcher entry is removed. Its files are not touched; the game stays installed by its own client."),
      confirmLabel: t("Remove from Ludex"),
      canDeleteFiles: false,
    };
  }
  return {
    kind: "uninstall",
    label: t("Uninstall"),
    title: t("Uninstall {title}?", { title }),
    message: t("{size} is freed on this device. Saves live outside the install folder and are kept.", { size: formatBytes(installed.sizeBytes) }),
    confirmLabel: t("Uninstall"),
    canDeleteFiles: false,
  };
}

/** Last path segment of a folder: what the player types to delete a linked folder. */
export function folderName(folder: string): string {
  const trimmed = folder.replace(/[\\/]+$/, "");
  const parts = trimmed.split(/[\\/]/);
  return parts[parts.length - 1] ?? trimmed;
}

/* ------------------------------- verify / repair --------------------------- */

export interface CheckSummary {
  title: string;
  description: string;
  tone: "success" | "danger" | "default";
  /** Files are missing or damaged: Repair can restore them. */
  repairable: boolean;
}

/** A file check, as one toast: what was read and what is wrong. */
export function verifySummary(report: Pick<VerifyReport, "status" | "filesChecked" | "bytesChecked" | "missing" | "corrupt" | "extra" | "message">): CheckSummary {
  const checked = t("{files} · {size} hashed", { files: tn(report.filesChecked, "1 file", "{count} files"), size: formatBytes(report.bytesChecked) });
  if (report.status === "noManifest") {
    return {
      title: t("No manifest"),
      description: report.message ?? t("This install has no file list to compare against. Build one from the desktop app."),
      tone: "default",
      repairable: false,
    };
  }
  if (report.status === "ok") {
    return { title: t("Every file matches the manifest."), description: checked, tone: "success", repairable: false };
  }
  const problems = [
    report.missing.length > 0 ? tn(report.missing.length, "1 missing file", "{count} missing files") : null,
    report.corrupt.length > 0 ? tn(report.corrupt.length, "1 damaged file", "{count} damaged files") : null,
    report.extra.length > 0 ? tn(report.extra.length, "1 extra file", "{count} extra files") : null,
  ].filter(Boolean);
  return {
    title: t("Needs repair"),
    description: `${problems.join(", ")} · ${checked}`,
    tone: "danger",
    repairable: report.missing.length + report.corrupt.length > 0,
  };
}

/** The outcome of a repair, as one toast. */
export function repairSummary(report: Pick<RepairReport, "repaired" | "failed" | "fallback" | "message">): CheckSummary {
  if (report.failed.length > 0) {
    return {
      title: t("Could not repair the files"),
      description: `${tn(report.failed.length, "1 file could not be restored.", "{count} files could not be restored.")} ${report.message}`.trim(),
      tone: "danger",
      repairable: true,
    };
  }
  if (report.fallback) {
    return { title: t("A full reinstall is needed"), description: report.message, tone: "default", repairable: false };
  }
  return {
    title: report.repaired.length > 0 ? t("Files repaired") : t("Nothing to repair"),
    description: report.repaired.length > 0 ? tn(report.repaired.length, "1 file restored from the server.", "{count} files restored from the server.") : report.message,
    tone: "success",
    repairable: false,
  };
}

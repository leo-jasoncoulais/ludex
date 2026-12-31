import type { JobMeter } from "@/lib/eta";
import { formatBytes, formatDuration, formatPercent, formatRelative, formatSpeed, installPhaseLabel } from "@/lib/format";
import { t } from "@/lib/i18n";
import {
  fileManifestLabel,
  isVerifyingJob,
  isWaitingForSpaceJob,
  jobDisplaySpeed,
  jobProgressPercent,
  manifestFallbackLabel,
  prefetchLabel,
  spaceWaitLabel,
  verifiedDigestLabel,
  verifyingElapsedLabel,
  verifyingLabel,
} from "@/lib/install-phase";
import { isTrulyResumable } from "@/lib/install-retry";
import type { InstallJob, InstallPhase } from "@/lib/types";
import type { JobAction, JobActionId, JobScope } from "./downloads-plan";

/* --------------------------------------------------------------------------
   What one install job says on screen.

   Same facts as the desktop Downloads row, cut for a TV: one line of numbers,
   at most two sentences of explanation, a tone. Pure, so the "never a frozen
   100 % bar" and "say why it waits" rules are tested without a store.
   -------------------------------------------------------------------------- */

export type JobTone = "signal" | "ok" | "warn" | "danger" | "muted";

export interface JobNote {
  text: string;
  tone: "warn" | "danger" | "info" | "muted";
}

export interface JobView {
  /** "Downloading", "Paused", "Failed": the phase in the player's words. */
  state: string;
  tone: JobTone;
  /** Numbers on one line: bytes, speed, time left, files. */
  facts: string[];
  /** Why it waits, why it failed, what a retry does. Most important first. */
  notes: JobNote[];
  /** "73%"; `null` while the phase has no meaningful percentage. */
  percent: string | null;
  /** Whether a bar is drawn at all (a job waiting for room has none). */
  meter: boolean;
  /** 0–1, or `null` for an indeterminate bar (starting, verifying, finalizing). */
  meterValue: number | null;
}

export interface JobViewInput {
  scope: JobScope;
  /** Smoothed rate and gated ETA from the sampling layer, when it has run. */
  meter?: JobMeter;
  /** Seconds until the next automatic retry; `null` when none is scheduled. */
  retryIn?: number | null;
}

/** Messages the desktop writes that only repeat the phase. */
const ROUTINE_MESSAGES: ReadonlySet<string> = new Set(["Downloading archive", "Queued", "Resuming", "Paused", "Cancelled"]);

/** History rows on screen at first, and added per "Show more": one row per game adds up. */
export const HISTORY_STEP = 12;

/** Phases the header narrates when no download is moving. */
const WORKING_PHASES: ReadonlySet<InstallPhase> = new Set(["verifying", "extracting", "finalizing"]);

function toneFor(job: InstallJob, scope: JobScope): JobTone {
  if (job.phase === "done") return "ok";
  if (job.phase === "error") return "danger";
  if (job.phase === "interrupted" || job.phase === "paused" || job.phase === "waitingForSpace") return "warn";
  if (scope === "history" || job.phase === "queued") return "muted";
  return "signal";
}

/** Per-job ETA: estimating, a gated duration, or "—" when the total is unknown. */
function etaLabel(job: InstallJob, meter?: JobMeter): string | null {
  if (!meter || meter.estimating) return t("Estimating…");
  if (meter.etaSeconds !== null) return t("{duration} left", { duration: formatDuration(meter.etaSeconds) });
  return job.bytesTotal ? null : "—";
}

/** When the row was written, on builds that report it. */
function finishedLabel(job: InstallJob): string | null {
  const value = (job as InstallJob & { createdAt?: string | null }).createdAt;
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) return null;
  return formatRelative(value);
}

export function jobView(job: InstallJob, { scope, meter, retryIn = null }: JobViewInput): JobView {
  const active = scope === "queue";
  const verifying = isVerifyingJob(job);
  const waitingForSpace = isWaitingForSpaceJob(job);
  const downloading = job.phase === "downloading";
  const percent = jobProgressPercent(job);
  // A download that has not received a byte yet has no rate and no bar value.
  const starting = downloading && job.bytesDone === 0;
  // Nothing on disk, still in line or stopped before the first byte: a size,
  // no "0 B of" and no bar.
  const untouched = job.bytesDone === 0 && (job.phase === "queued" || (!active && job.phase !== "done"));
  // Unpacking that has not reported a file yet: a moving bar, not a flat 0 %.
  const unpacking = job.phase === "extracting" || job.phase === "finalizing";
  const blind = starting || (unpacking && job.bytesDone === 0);

  const facts: string[] = [];
  const notes: JobNote[] = [];

  if (job.phase === "done") {
    facts.push(formatBytes(job.bytesTotal ?? job.bytesDone));
  } else if (waitingForSpace) {
    if (job.bytesTotal) facts.push(formatBytes(job.bytesTotal));
  } else if (starting) {
    facts.push(t("Starting"));
    if (job.bytesTotal) facts.push(formatBytes(job.bytesTotal));
  } else if (verifying) {
    const label = verifyingLabel(job);
    if (label) facts.push(label);
    if (meter) facts.push(verifyingElapsedLabel(meter.elapsedMs));
  } else if (untouched) {
    if (job.bytesTotal) facts.push(formatBytes(job.bytesTotal));
  } else if (unpacking) {
    // The desktop counts files when the archive has no byte total, so the
    // numbers stay in its message; the row only says how long it has run.
    if (meter) {
      facts.push(
        t("{phase} for {duration}", {
          phase: installPhaseLabel(job.phase),
          duration: formatDuration(meter.elapsedMs / 1000),
        }),
      );
    }
  } else {
    facts.push(
      job.bytesTotal
        ? t("{done} of {total}", { done: formatBytes(job.bytesDone), total: formatBytes(job.bytesTotal) })
        : formatBytes(job.bytesDone),
    );
    const speed = jobDisplaySpeed(job, meter?.speedBps);
    if (!job.reconnecting && speed > 0) facts.push(formatSpeed(speed));
    if (downloading && !job.reconnecting) {
      const eta = etaLabel(job, meter);
      if (eta) facts.push(eta);
    }
    const files = fileManifestLabel(job);
    if (files) facts.push(files);
    else if (job.entriesTotal) facts.push(t("{done}/{total} files", { done: job.entriesDone ?? 0, total: job.entriesTotal }));
  }
  const finished = active ? null : finishedLabel(job);
  if (finished) facts.push(finished);

  if (job.reconnecting) {
    notes.push({
      tone: "warn",
      text: job.waitingForNetwork
        ? t("Waiting for the network")
        : retryIn !== null
          ? t("Retrying in {seconds} s, attempt {attempt}", { seconds: retryIn, attempt: job.attempt })
          : t("Connection lost, resuming from {percent}", { percent: formatPercent(percent ?? 0) }),
    });
  }
  if (waitingForSpace) notes.push({ tone: "warn", text: spaceWaitLabel(job) ?? t("Waiting for disk space") });
  // The space sentence already says what the desktop message says.
  if (job.message && !ROUTINE_MESSAGES.has(job.message) && !waitingForSpace && !verifying) {
    notes.push({ tone: job.phase === "error" ? "danger" : "muted", text: job.message });
  }
  if (job.phase === "interrupted" && isTrulyResumable(job)) {
    notes.push({ tone: "warn", text: t("resume keeps the bytes already received") });
  }
  const prefetch = prefetchLabel(job);
  if (prefetch) notes.push({ tone: "info", text: prefetch });
  const fallback = manifestFallbackLabel(job);
  if (fallback) notes.push({ tone: "muted", text: fallback });

  // A finished row keeps no bar; a failed one shows how far it got.
  const meterShown =
    (active && !waitingForSpace && !untouched) || (job.phase !== "done" && percent !== null && percent > 0);
  return {
    state: installPhaseLabel(job.phase),
    tone: toneFor(job, scope),
    facts,
    notes,
    percent:
      percent === null || blind || untouched || waitingForSpace || job.phase === "done" ? null : formatPercent(percent),
    meter: meterShown,
    meterValue: blind || percent === null ? null : percent / 100,
  };
}

/** The sentence under a job's title in its action sheet: state, reason, proof. */
export function jobSheetMessage(job: InstallJob, view: JobView): string {
  const parts = [view.state, ...view.facts.slice(0, 1), ...view.notes.map((note) => note.text)];
  const digest = verifiedDigestLabel(job);
  if (digest) parts.push(t("Archive verified · {digest}", { digest }));
  return parts.filter(Boolean).join(" · ");
}

/** Button and sheet label of one action. */
export function actionLabel(action: Pick<JobAction, "id">, job: Pick<InstallJob, "stream">): string {
  switch (action.id) {
    case "pause":
      return t("Pause");
    case "resume":
      return t("Resume");
    case "restart":
      return job.stream ? t("Restart stream") : t("Restart");
    case "retryNow":
      return t("Retry now");
    case "checkSpace":
      return t("Check again");
    case "retryAsDownload":
      return t("Retry as download");
    case "moveTop":
      return t("Move to the top");
    case "moveUp":
      return t("Move up");
    case "moveDown":
      return t("Move down");
    case "openGame":
      return t("Game page");
    case "openFolder":
      return t("Open folder");
    case "remove":
      return t("Remove from history");
    case "cancel":
      return t("Cancel install");
  }
}

/** One line of help under a sheet option; `undefined` when the label says it all. */
export function actionDetail(id: JobActionId): string | undefined {
  switch (id) {
    case "resume":
      return t("Continues from the saved checkpoint with the same job");
    case "restart":
      return t("Starts from zero and reuses the same Downloads row");
    case "retryNow":
      return t("Skips the current wait and retries immediately");
    case "checkSpace":
      return t("Re-evaluates the disk reservation of this install");
    case "retryAsDownload":
      return t("Downloads the archive instead and resumes with the same job");
    case "moveTop":
      return t("It starts as soon as the running install is done");
    case "remove":
      return t("Only the history entry is deleted; the installed files and any .part download are kept");
    default:
      return undefined;
  }
}

/** Header line: how the whole queue is doing. */
export function queueFacts(summary: {
  activeCount: number;
  percent: number | null;
  speedBps: number;
  eta: string | null;
  phase: InstallPhase | null;
}): string[] {
  if (summary.activeCount === 0) return [];
  const facts = [t("{count} active", { count: summary.activeCount })];
  if (summary.percent !== null) facts.push(t("{percent} overall", { percent: formatPercent(summary.percent) }));
  if (summary.speedBps > 0) facts.push(formatSpeed(summary.speedBps));
  if (summary.eta) facts.push(t("{duration} left", { duration: summary.eta }));
  else if (summary.phase && WORKING_PHASES.has(summary.phase)) facts.push(`${installPhaseLabel(summary.phase)}…`);
  return facts;
}

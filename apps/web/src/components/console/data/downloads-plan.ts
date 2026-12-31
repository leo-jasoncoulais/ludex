import { canMoveDown, canMoveUp, isReorderableJob, waitingQueue } from "@/lib/install-queue";
import { isVerifyingJob, isWaitingForSpaceJob } from "@/lib/install-phase";
import { canRetryJob, canRetryNow, isTrulyResumable } from "@/lib/install-retry";
import type { InstallJob } from "@/lib/types";

/* --------------------------------------------------------------------------
   What a pad can do to one install job.

   The desktop Downloads row decides its buttons from the job's phase and a
   handful of flags. The Console draws the same decisions as an action sheet,
   a hero button strip and three shortcuts, so the rules live here once: a job
   in, an ordered list of valid actions out. Nothing in the list is ever a
   dead button; an action that exists but cannot run on this build says why.
   -------------------------------------------------------------------------- */

export type JobActionId =
  | "pause"
  | "resume"
  | "restart"
  | "retryNow"
  | "checkSpace"
  | "retryAsDownload"
  | "moveTop"
  | "moveUp"
  | "moveDown"
  | "openGame"
  | "openFolder"
  | "remove"
  | "cancel";

export interface JobAction {
  id: JobActionId;
  /** Ask first: it throws work away, or it leaves the list for good. */
  confirm: boolean;
  /** The action exists for this job but this build cannot run it. */
  desktopOnly: boolean;
}

/** `queue` rows are running or waiting; `history` rows reached a terminal phase. */
export type JobScope = "queue" | "history";

export interface PlanContext {
  scope: JobScope;
  /** The active list, in queue order: it decides what can move where. */
  active: InstallJob[];
  /** Native desktop build; a browser cannot open a folder. */
  native: boolean;
}

/** Rows whose history entry may be deleted; mirrors the desktop screen (#100). */
const REMOVABLE_PHASES: ReadonlySet<InstallJob["phase"]> = new Set(["done", "cancelled", "error", "interrupted"]);

const action = (id: JobActionId, confirm = false, desktopOnly = false): JobAction => ({ id, confirm, desktopOnly });

/** A stream without a per-entry checkpoint cannot be paused: it has nothing to resume from. */
function isPausable(job: InstallJob): boolean {
  const pausablePhase = job.phase === "queued" || job.phase === "downloading" || isVerifyingJob(job);
  return pausablePhase && (job.stream !== true || job.resumable);
}

/**
 * Every action valid for `job`, most likely first, the destructive one last.
 *
 * Queue: the transfer controls, then the queue order, then where to go, then
 * cancel. History: retry, then where to go, then remove.
 */
export function jobActions(job: InstallJob, context: PlanContext): JobAction[] {
  const list: JobAction[] = [];
  const retryable = canRetryJob(job);
  const folder = job.installPath ? [action("openFolder", false, !context.native)] : [];

  if (context.scope === "queue") {
    if (canRetryNow(job)) list.push(action("retryNow"));
    if (isWaitingForSpaceJob(job)) list.push(action("checkSpace"));
    if (isPausable(job)) list.push(action("pause"));
    // A paused job always continues from its checkpoint.
    if (retryable) list.push(isTrulyResumable(job) ? action("resume") : action("restart", true));
    if (isReorderableJob(job)) {
      const place = waitingQueue(context.active).findIndex((entry) => entry.jobId === job.jobId);
      // One place from the top, "up" and "to the top" are the same move.
      if (place > 1) list.push(action("moveTop"));
      if (canMoveUp(context.active, job.jobId)) list.push(action("moveUp"));
      if (canMoveDown(context.active, job.jobId)) list.push(action("moveDown"));
    }
    list.push(action("openGame"), ...folder, action("cancel", true));
    return list;
  }

  if (retryable) {
    list.push(isTrulyResumable(job) ? action("resume") : action("restart", true));
    // Same job, same row: only the transport changes (#205/#208).
    if (job.stream) list.push(action("retryAsDownload"));
  }
  list.push(action("openGame"), ...folder);
  if (REMOVABLE_PHASES.has(job.phase)) {
    // Removing a failed row is the only way to lose sight of its retry.
    list.push(action("remove", job.phase === "error" || job.phase === "interrupted"));
  }
  return list;
}

const find = (actions: readonly JobAction[], ...ids: JobActionId[]): JobAction | null =>
  actions.find((entry) => ids.includes(entry.id)) ?? null;

/** The one action X runs on a job: stop it, or get it going again. */
export function quickAction(actions: readonly JobAction[]): JobAction | null {
  return find(actions, "pause", "resume", "restart");
}

/** LT and RT move a waiting job one place; `null` when it cannot go that way. */
export function moveActions(actions: readonly JobAction[]): { up: JobAction | null; down: JobAction | null } {
  return { up: find(actions, "moveUp"), down: find(actions, "moveDown") };
}

/** A hero button. `toggle` is one slot, so Pause turning into Resume keeps the ring. */
export interface HeroSlot {
  slot: "toggle" | "retryNow" | "checkSpace" | "cancel" | "openGame" | "more";
  /** `null` for the "More" slot, which opens the full sheet. */
  action: JobAction | null;
}

/**
 * The buttons under the running install: its transfer controls, the game page
 * and cancel, always last. Anything else the job allows (queue order, folder)
 * sits behind "More", which only appears when there is something behind it.
 */
export function heroSlots(actions: readonly JobAction[]): HeroSlot[] {
  const slots: HeroSlot[] = [];
  const shown = new Set<JobActionId>();
  const add = (slot: HeroSlot["slot"], entry: JobAction | null) => {
    if (!entry) return;
    shown.add(entry.id);
    slots.push({ slot, action: entry });
  };
  add("retryNow", find(actions, "retryNow"));
  add("checkSpace", find(actions, "checkSpace"));
  add("toggle", quickAction(actions));
  add("openGame", find(actions, "openGame"));
  const cancel = find(actions, "cancel");
  if (cancel) shown.add(cancel.id);
  if (actions.some((entry) => !shown.has(entry.id))) slots.push({ slot: "more", action: null });
  // Last, like in the sheet: the ring never opens on the destructive button.
  if (cancel) slots.push({ slot: "cancel", action: cancel });
  return slots;
}

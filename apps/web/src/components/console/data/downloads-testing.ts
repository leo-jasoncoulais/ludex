import type { InstallJob } from "@/lib/types";

/** An install job for the unit tests of the activity screens: quiet defaults, one phase. */
export function job(jobId: string, phase: InstallJob["phase"], over: Partial<InstallJob> = {}): InstallJob {
  return {
    jobId,
    gameId: Number(jobId.replace(/\D/g, "")) || 1,
    versionId: 1,
    phase,
    bytesDone: 0,
    bytesTotal: 1000,
    speedBps: 0,
    message: null,
    installPath: null,
    stream: false,
    resumable: false,
    entriesDone: null,
    entriesTotal: null,
    currentEntry: null,
    resumedEntries: null,
    reconnecting: false,
    attempt: 1,
    lastError: null,
    stalledForMs: null,
    nextRetryAt: null,
    httpStatus: null,
    waitingForNetwork: false,
    queuePosition: null,
    prefetching: false,
    space: null,
    verifiedSha256: null,
    ...over,
  };
}

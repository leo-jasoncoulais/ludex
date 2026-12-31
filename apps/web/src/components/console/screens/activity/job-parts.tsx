import { memo, useEffect, useState } from "react";
import {
  ArrowDownToLine,
  Ban,
  Check,
  ChevronRight,
  CircleAlert,
  Ellipsis,
  Gamepad2,
  HardDrive,
  ListOrdered,
  PackageOpen,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Unplug,
  X,
} from "lucide-react";
import { ArtPlate } from "@/components/art/cover";
import { isRunningJob } from "@/lib/install-queue";
import { secondsUntilRetry } from "@/lib/install-retry";
import { t } from "@/lib/i18n";
import type { InstallJob } from "@/lib/types";
import { useDownloadsSnapshot } from "@/state/downloads";
import type { HeroSlot, JobScope } from "../../data/downloads-plan";
import { actionLabel, jobView, type JobNote, type JobView } from "../../data/downloads-view";
import { Button, Meter, MetaLine } from "../../ui/controls";
import { Focusable } from "../../ui/scope";

/* --------------------------------------------------------------------------
   The pieces of the Downloads screen that show one job.

   A transfer ticks once a second. Only the leaf that prints the numbers reads
   the sampling layer, and only the job that changed gets a new object from the
   store, so a tick repaints one line of text and moves one meter (a transform)
   instead of the list.
   -------------------------------------------------------------------------- */

export interface JobArtwork {
  coverUrl: string | null;
  backgroundUrl: string | null;
}

/** Ticks once a second, and only while a retry is scheduled (#212). */
function useRetrySeconds(nextRetryAt: string | null): number | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!nextRetryAt) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [nextRetryAt]);
  return secondsUntilRetry(nextRetryAt, now);
}

/** The job as the player reads it, with the smoothed rate and gated ETA. */
function useLiveView(job: InstallJob, scope: JobScope): JobView {
  const meter = useDownloadsSnapshot().meters[job.jobId];
  const retryIn = useRetrySeconds(job.nextRetryAt);
  return jobView(job, { scope, meter, retryIn });
}

const JobArt = memo(function JobArt({ title, art, className }: { title: string; art: JobArtwork | null; className: string }) {
  return (
    <ArtPlate
      title={title}
      artUrl={art?.backgroundUrl ?? art?.coverUrl ?? null}
      fallbackUrls={[art?.coverUrl]}
      className={className}
    />
  );
});

function meterTone(view: JobView): "signal" | "ok" | "danger" | "muted" {
  if (view.tone === "danger") return "danger";
  return view.tone === "signal" ? "signal" : "muted";
}

function Notes({ notes, limit }: { notes: readonly JobNote[]; limit: number }) {
  if (notes.length === 0) return null;
  return (
    <>
      {notes.slice(0, limit).map((note) => (
        <p key={note.text} className="cx-job-note" data-tone={note.tone}>
          {note.text}
        </p>
      ))}
    </>
  );
}

/* ---------------------------------- hero ---------------------------------- */

function slotIcon(slot: HeroSlot) {
  switch (slot.slot) {
    case "toggle":
      if (slot.action?.id === "pause") return <Pause aria-hidden="true" />;
      return slot.action?.id === "restart" ? <RotateCcw aria-hidden="true" /> : <Play aria-hidden="true" />;
    case "retryNow":
    case "checkSpace":
      return <RefreshCw aria-hidden="true" />;
    case "cancel":
      return <X aria-hidden="true" />;
    case "openGame":
      return <Gamepad2 aria-hidden="true" />;
    case "more":
      return <Ellipsis aria-hidden="true" />;
  }
}

const HeroActions = memo(function HeroActions({
  stream,
  slots,
  anchor,
  onFocusKey,
  onSlot,
}: {
  /** A stream install restarts as a stream; the label says so. */
  stream: boolean;
  slots: readonly HeroSlot[];
  /** The focus key that takes the ring when the screen needs a landing spot. */
  anchor: string | null;
  onFocusKey: (key: string) => void;
  onSlot: (slot: HeroSlot["slot"]) => void;
}) {
  return (
    <div className="cx-dl-hero-actions" data-cx-contain="x" data-cx-group="">
      {slots.map((slot) => {
        const key = `hero:${slot.slot}`;
        const control = slot.slot === "toggle" || slot.slot === "retryNow" || slot.slot === "checkSpace";
        return (
          <Button
            key={slot.slot}
            variant={control && slot === slots[0] ? "primary" : slot.slot === "cancel" ? "danger" : "secondary"}
            icon={slotIcon(slot)}
            autoFocus={anchor === key}
            // Coming up from the queue lands on the first button, not on the
            // one that happens to sit above the row's middle.
            data-cx-entry={slot === slots[0] ? "" : undefined}
            onFocused={() => onFocusKey(key)}
            onPress={() => onSlot(slot.slot)}
            data-testid={`downloads-hero-${slot.slot}`}
          >
            {slot.action ? actionLabel(slot.action, { stream }) : t("More")}
          </Button>
        );
      })}
    </div>
  );
});

/** Numbers, bar and explanation of the lead job: the part that moves every second. */
function HeroLive({ job, title }: { job: InstallJob; title: string }) {
  const view = useLiveView(job, "queue");
  return (
    <>
      <p className="cx-dl-hero-state" data-tone={view.tone}>
        {view.state}
        {job.stream && <span className="cx-dl-hero-mode">{t("Stream install")}</span>}
      </p>
      <div className="cx-dl-hero-headline">
        <h2 className="cx-dl-hero-title" data-long={title.length > 28 ? "true" : undefined} data-testid="downloads-hero-title">
          {title}
        </h2>
        {view.percent && <span className="cx-dl-hero-percent">{view.percent}</span>}
      </div>
      {view.meter && <Meter value={view.meterValue} tone={meterTone(view)} className="cx-dl-hero-meter" />}
      <MetaLine items={view.facts} className="cx-dl-hero-facts" />
      <Notes notes={view.notes} limit={2} />
    </>
  );
}

/** The install at the head of the queue, as a card with its controls. */
export const DownloadHero = memo(function DownloadHero({
  job,
  title,
  art,
  slots,
  anchor,
  onFocusKey,
  onSlot,
}: {
  job: InstallJob;
  title: string;
  art: JobArtwork | null;
  slots: readonly HeroSlot[];
  anchor: string | null;
  onFocusKey: (key: string) => void;
  onSlot: (slot: HeroSlot["slot"]) => void;
}) {
  return (
    <section className="cx-dl-hero" data-cx-snap="" data-testid="downloads-hero" aria-label={title}>
      <div className="cx-dl-hero-art">
        <JobArt title={title} art={art} className="cx-dl-plate" />
      </div>
      <div className="cx-dl-hero-copy">
        <HeroLive job={job} title={title} />
        <HeroActions stream={job.stream} slots={slots} anchor={anchor} onFocusKey={onFocusKey} onSlot={onSlot} />
      </div>
    </section>
  );
});

/* ---------------------------------- rows ---------------------------------- */

function StateIcon({ job }: { job: InstallJob }) {
  switch (job.phase) {
    case "done":
      return <Check aria-hidden="true" />;
    case "error":
      return <CircleAlert aria-hidden="true" />;
    case "interrupted":
      return <Unplug aria-hidden="true" />;
    case "cancelled":
      return <Ban aria-hidden="true" />;
    case "paused":
      return <Pause aria-hidden="true" />;
    case "waitingForSpace":
      return <HardDrive aria-hidden="true" />;
    case "queued":
      return <ListOrdered aria-hidden="true" />;
    case "verifying":
      return <ShieldCheck aria-hidden="true" />;
    case "extracting":
    case "finalizing":
      return <PackageOpen aria-hidden="true" />;
    default:
      return <ArrowDownToLine aria-hidden="true" />;
  }
}

function RowBody({ job, title, view, rank }: { job: InstallJob; title: string; view: JobView; rank: number | null }) {
  return (
    <>
      <span className="cx-job-text">
        <span className="cx-job-title">{title}</span>
        <MetaLine items={view.facts} className="cx-job-facts" />
        <Notes notes={view.notes} limit={1} />
        {view.meter && <Meter value={view.meterValue} tone={meterTone(view)} size="sm" className="cx-job-meter" />}
      </span>
      <span className="cx-job-state" data-tone={view.tone}>
        <span className="cx-job-state-label">
          <StateIcon job={job} />
          {view.state}
        </span>
        <span className="cx-job-state-detail">{view.percent ?? (rank !== null ? t("Queue #{rank}", { rank }) : "")}</span>
      </span>
      <ChevronRight className="cx-job-chevron" aria-hidden="true" />
    </>
  );
}

/** A running row re-reads the sampling layer every second; a waiting one never does. */
function LiveRowBody({ job, title, rank }: { job: InstallJob; title: string; rank: number | null }) {
  const view = useLiveView(job, "queue");
  return <RowBody job={job} title={title} view={view} rank={rank} />;
}

export const DownloadRow = memo(function DownloadRow({
  job,
  scope,
  title,
  art,
  rank,
  focusKey,
  anchor,
  onFocusKey,
  onOpen,
}: {
  job: InstallJob;
  scope: JobScope;
  title: string;
  art: JobArtwork | null;
  /** 1-based place in the waiting queue; `null` for running and finished rows. */
  rank: number | null;
  focusKey: string;
  anchor: boolean;
  onFocusKey: (key: string) => void;
  onOpen: (jobId: string, scope: JobScope) => void;
}) {
  const live = scope === "queue" && (isRunningJob(job) || job.reconnecting);
  return (
    <Focusable
      className="cx-job"
      data-scope={scope}
      data-job-id={job.jobId}
      data-testid={`downloads-row-${job.jobId}`}
      aria-label={t("{title}, {phase}", { title, phase: jobView(job, { scope }).state })}
      autoFocus={anchor}
      onFocused={() => onFocusKey(focusKey)}
      onPress={() => onOpen(job.jobId, scope)}
    >
      <span className="cx-job-art">
        <JobArt title={title} art={art} className="cx-dl-plate" />
      </span>
      {live ? (
        <LiveRowBody job={job} title={title} rank={rank} />
      ) : (
        <RowBody job={job} title={title} view={jobView(job, { scope })} rank={rank} />
      )}
    </Focusable>
  );
});

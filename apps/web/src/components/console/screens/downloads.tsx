import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Download, LibraryBig, MonitorDown, Trash2 } from "lucide-react";
import { useAllGames } from "@/lib/hooks";
import { t, tn } from "@/lib/i18n";
import { waitingQueue } from "@/lib/install-queue";
import { isNative } from "@/lib/native";
import { consolePathFor } from "@/lib/console/routes";
import type { InstallJob } from "@/lib/types";
import { useActiveJobs, useDownloadsActions, useHistoryJobs, useQueueSummary } from "@/state/downloads";
import { useConsole, useScreenActive } from "../core/context";
import { focusElement, reveal } from "../core/focus";
import { markFocus, resolveFocus, sameMark, type FocusEntry, type FocusMark } from "../data/downloads-focus";
import {
  heroSlots,
  jobActions,
  moveActions,
  quickAction,
  type HeroSlot,
  type JobAction,
  type JobActionId,
  type JobScope,
} from "../data/downloads-plan";
import { HISTORY_STEP, actionDetail, actionLabel, jobSheetMessage, jobView, queueFacts } from "../data/downloads-view";
import { TopBar } from "../shell/top-bar";
import { Button, EmptyState, MetaLine } from "../ui/controls";
import { Screen, Scroller } from "../ui/scope";
import { DownloadHero, DownloadRow, type JobArtwork } from "./activity/job-parts";

/* --------------------------------------------------------------------------
   Downloads.

   The install at the head of the queue is a card with its own buttons; what
   waits behind it and what already finished are rows. A on a row opens every
   action that job allows, X stops or restarts the job under the ring, and the
   triggers move a waiting job one place. The legend only ever names what the
   focused job can really do.
   -------------------------------------------------------------------------- */

const NONE_CLEARED: ReadonlySet<InstallJob> = new Set();

const signature = (actions: readonly JobAction[]) =>
  actions.map((entry) => `${entry.id}:${entry.confirm ? 1 : 0}:${entry.desktopOnly ? 1 : 0}`).join("|");

/** The header line. A leaf, so the queue's once-a-second sample repaints one line. */
function QueueSummaryLine() {
  const summary = useQueueSummary();
  return <MetaLine items={queueFacts(summary)} className="cx-dl-summary" />;
}

export function DownloadsScreen() {
  const { nav, confirm, choose, toast, setBackdrop } = useConsole();
  const screenActive = useScreenActive();
  const actions = useDownloadsActions();
  const active = useActiveJobs();
  const listed = useHistoryJobs();
  // The store only swaps its list when a surviving job changed, so a clear
  // with nothing running would leave the rows it just removed on screen.
  // Held by identity: a row that comes back (a retry that fails again) is a
  // new object and shows up as usual.
  const [cleared, setCleared] = useState<ReadonlySet<InstallJob>>(NONE_CLEARED);
  const history = useMemo(
    () => (cleared.size === 0 ? listed : listed.filter((job) => !cleared.has(job))),
    [listed, cleared],
  );
  const games = useAllGames();
  const native = isNative();

  const artById = useMemo(() => {
    const map = new Map<number, JobArtwork>();
    for (const game of games.data?.items ?? []) map.set(game.id, { coverUrl: game.coverUrl, backgroundUrl: game.backgroundUrl });
    return map;
  }, [games.data]);

  const lead = active[0] ?? null;
  const queued = useMemo(() => active.slice(1), [active]);
  const { titleFor } = actions;

  /* ------------------------------ action plan ------------------------------ */

  const leadActions = lead ? jobActions(lead, { scope: "queue", active, native }) : [];
  const leadSignature = signature(leadActions);
  // The buttons only change when the plan does, not on every progress tick.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const slots = useMemo(() => heroSlots(leadActions), [leadSignature]);

  // Jobs by id as of the last render: a sheet or a shortcut acts on what the
  // job is now, not on what it was when the ring landed on it.
  const jobsRef = useRef({ active, history });
  jobsRef.current = { active, history };

  const findJob = useCallback((jobId: string): { job: InstallJob; scope: JobScope } | null => {
    const current = jobsRef.current;
    const running = current.active.find((entry) => entry.jobId === jobId);
    if (running) return { job: running, scope: "queue" };
    const finished = current.history.find((entry) => entry.jobId === jobId);
    return finished ? { job: finished, scope: "history" } : null;
  }, []);

  const planFor = useCallback(
    (job: InstallJob, scope: JobScope) => jobActions(job, { scope, active: jobsRef.current.active, native }),
    [native],
  );

  const run = useCallback(
    async (jobId: string, id: JobActionId) => {
      const found = findJob(jobId);
      const action = found ? planFor(found.job, found.scope).find((entry) => entry.id === id) : undefined;
      if (!found || !action) {
        // The job moved on while a sheet was open (it finished, it started).
        toast({ title: t("Not available"), description: t("This install changed in the meantime.") });
        return;
      }
      const { job } = found;
      const title = titleFor(job);
      switch (action.id) {
        case "pause":
          return actions.pause(job.jobId);
        case "resume":
          await actions.resume(job, { title });
          return;
        case "restart": {
          const accepted = await confirm({
            title: t("Restart the install?"),
            message: t(
              "{title} has no saved checkpoint, so restarting starts it from zero. The same Downloads row is reused; no second job is created.",
              { title },
            ),
            confirmLabel: actionLabel(action, job),
          });
          if (!accepted) return;
          // Same job id, same history row: only the transport is chosen here.
          if (job.stream) await actions.retryStream(job, { title });
          else await actions.resume(job, { title });
          return;
        }
        case "retryAsDownload":
          await actions.retryAsDownload(job, { title });
          return;
        case "retryNow":
          return actions.retryNow(job.jobId);
        case "checkSpace":
          return actions.checkSpace(job.jobId);
        case "moveTop":
          return actions.reorder(job.jobId, "top");
        case "moveUp":
          return actions.reorder(job.jobId, "up");
        case "moveDown":
          return actions.reorder(job.jobId, "down");
        case "openGame":
          nav.go(consolePathFor("game", { gameId: job.gameId }));
          return;
        case "openFolder":
          if (job.installPath) await actions.openFolder(job.installPath);
          return;
        case "remove": {
          if (action.confirm) {
            const accepted = await confirm({
              title: t("Remove from Download history?"),
              message: t(
                "{title} keeps its files, including a partial download. Only this Downloads entry is removed, and with it the way to resume from here.",
                { title },
              ),
              confirmLabel: t("Remove from history"),
              danger: true,
            });
            if (!accepted) return;
          }
          return actions.remove(job.jobId);
        }
        case "cancel": {
          const accepted = await confirm({
            title: t("Cancel the install of {title}?", { title }),
            message: t("It leaves the queue and moves to History, where it can be started again."),
            confirmLabel: t("Cancel install"),
            cancelLabel: t("Keep installing"),
            danger: true,
          });
          if (accepted) await actions.cancel(job.jobId);
          return;
        }
      }
    },
    [actions, confirm, findJob, nav, planFor, titleFor, toast],
  );

  /** A on a row, and "More" on the hero: everything the job allows, as a sheet. */
  const openSheet = useCallback(
    async (jobId: string) => {
      const found = findJob(jobId);
      if (!found) return;
      const { job, scope } = found;
      const picked = await choose<JobActionId>({
        title: titleFor(job),
        message: jobSheetMessage(job, jobView(job, { scope })),
        options: planFor(job, scope).map((entry) => {
          // Said on the row itself, and again in the toast if it is pressed.
          const reason = entry.desktopOnly ? t("Folder paths live on the desktop") : undefined;
          return {
            value: entry.id,
            label: actionLabel(entry, job),
            detail: reason ?? actionDetail(entry.id),
            disabled: entry.desktopOnly,
            reason,
          };
        }),
      });
      if (picked !== null) await run(jobId, picked);
    },
    [choose, findJob, planFor, run, titleFor],
  );

  const leadId = lead?.jobId ?? null;
  const onSlot = useCallback(
    (slot: HeroSlot["slot"]) => {
      if (!leadId) return;
      if (slot === "more") {
        void openSheet(leadId);
        return;
      }
      const found = findJob(leadId);
      const entry = found ? heroSlots(planFor(found.job, "queue")).find((item) => item.slot === slot) : undefined;
      if (entry?.action) void run(leadId, entry.action.id);
    },
    [findJob, leadId, openSheet, planFor, run],
  );
  const onOpenRow = useCallback((jobId: string) => void openSheet(jobId), [openSheet]);

  const clearHistory = useCallback(async () => {
    const accepted = await confirm({
      title: t("Clear the download history?"),
      message: t("Every finished, failed and cancelled entry leaves the list. Install folders and partial downloads are kept."),
      confirmLabel: t("Clear history"),
      danger: true,
    });
    if (!accepted) return;
    const shown = jobsRef.current.history;
    const cleared = await actions.clearHistory();
    if (cleared > 0) {
      setCleared(new Set(shown));
      toast({
        title: t("Finished downloads cleared"),
        description: tn(
          cleared,
          "1 entry removed from history. Install folders are kept.",
          "{count} entries removed from history. Install folders are kept.",
        ),
      });
    }
  }, [actions, confirm, toast]);

  /* --------------------------------- focus --------------------------------- */

  // The history holds one row per game ever installed, so it is shown a
  // screenful at a time instead of mounting hundreds of rows.
  const [historyLimit, setHistoryLimit] = useState(HISTORY_STEP);
  const shownHistory = useMemo(() => history.slice(0, historyLimit), [history, historyLimit]);
  const hiddenCount = history.length - shownHistory.length;

  const idle = actions.available && lead === null && history.length > 0;
  const slotKey = slots.map((slot) => slot.slot).join(",");
  const queueKey = queued.map((job) => job.jobId).join(",");
  const historyKey = shownHistory.map((job) => job.jobId).join(",");
  const hasMore = hiddenCount > 0;
  const entries = useMemo<FocusEntry[]>(() => {
    const list: FocusEntry[] = [];
    if (leadId) for (const slot of slotKey.split(",").filter(Boolean)) list.push({ key: `hero:${slot}`, jobId: leadId });
    if (idle) list.push({ key: "idle:library", jobId: null });
    for (const jobId of queueKey.split(",").filter(Boolean)) list.push({ key: `queue:${jobId}`, jobId });
    for (const jobId of historyKey.split(",").filter(Boolean)) list.push({ key: `history:${jobId}`, jobId });
    if (hasMore) list.push({ key: "tools:more", jobId: null });
    if (historyKey) list.push({ key: "tools:clear", jobId: null });
    return list;
  }, [leadId, slotKey, idle, queueKey, historyKey, hasMore]);
  const entriesRef = useRef(entries);
  entriesRef.current = entries;

  // Where the ring is, kept in step with the list. When the control under it
  // goes away (a job finishes, a row is removed), `anchor` names the control
  // that inherits the ring and the scope lands there instead of on the tabs.
  const [mark, setMark] = useState<FocusMark | null>(null);
  const anchor = resolveFocus(entries, mark);
  const settled = mark && anchor ? markFocus(entries, anchor) : mark;
  if (!sameMark(mark, settled)) setMark(settled);

  const onFocusKey = useCallback((key: string) => {
    const next = markFocus(entriesRef.current, key);
    setMark((current) => (sameMark(current, next) ? current : next));
  }, []);

  // A reorder moves the focused row without moving the ring: scroll after it.
  const pageRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = document.activeElement;
    if (element instanceof HTMLElement && pageRef.current?.contains(element)) reveal(element);
  }, [leadId, queueKey, historyKey]);

  // "Show more" hands the ring to the first row it revealed.
  const revealedRef = useRef<string | null>(null);
  const showMore = () => {
    revealedRef.current = history[historyLimit]?.jobId ?? null;
    setHistoryLimit((limit) => limit + HISTORY_STEP);
  };
  useLayoutEffect(() => {
    const jobId = revealedRef.current;
    revealedRef.current = null;
    if (!jobId) return;
    const row = Array.from(pageRef.current?.querySelectorAll<HTMLElement>("[data-job-id]") ?? []).find(
      (element) => element.dataset.jobId === jobId && element.dataset.scope === "history",
    );
    if (row) focusElement(row);
  }, [historyLimit]);

  // Whether the ring is on a job at all: on the tabs, X and the triggers are silent.
  const [inContent, setInContent] = useState(false);
  const focused = inContent && mark?.jobId ? findJob(mark.jobId) : null;
  const focusedPlan = focused ? jobActions(focused.job, { scope: focused.scope, active, native }) : [];
  const quick = quickAction(focusedPlan);
  const move = moveActions(focusedPlan);
  const onRow = inContent && mark !== null && (mark.section === "queue" || mark.section === "history");

  /* -------------------------------- backdrop -------------------------------- */

  const leadTitle = lead ? titleFor(lead) : null;
  const leadArt = lead ? (artById.get(lead.gameId) ?? null) : null;
  const leadArtUrl = leadArt?.backgroundUrl ?? leadArt?.coverUrl ?? null;
  useEffect(() => {
    if (screenActive) setBackdrop(leadTitle === null ? null : { title: leadTitle, url: leadArtUrl });
  }, [screenActive, leadTitle, leadArtUrl, setBackdrop]);

  /* --------------------------------- render -------------------------------- */

  const waiting = waitingQueue(active);
  const rankOf = (job: InstallJob): number | null => {
    const index = waiting.findIndex((entry) => entry.jobId === job.jobId);
    return index >= 0 ? index + 1 : null;
  };
  const toLibrary = () => nav.switchTab("library");

  return (
    <Screen
      id="downloads"
      aria-label={t("Downloads")}
      confirmLabel={onRow ? t("Options") : undefined}
      shortcuts={{
        x: focused && quick ? { label: actionLabel(quick, focused.job), run: () => void run(focused.job.jobId, quick.id) } : null,
        lt: focused && move.up ? { label: t("Move up"), run: () => void run(focused.job.jobId, "moveUp") } : null,
        rt: focused && move.down ? { label: t("Move down"), run: () => void run(focused.job.jobId, "moveDown") } : null,
      }}
    >
      <TopBar />
      <div
        ref={pageRef}
        className="cx-page"
        onFocus={() => setInContent(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setInContent(false);
        }}
      >
        {!actions.available ? (
          <EmptyState
            icon={<MonitorDown aria-hidden="true" />}
            title={t("Downloads live on the desktop")}
            message={t("Install jobs run inside the Ludex desktop app.")}
          >
            <Button variant="primary" size="lg" autoFocus icon={<LibraryBig aria-hidden="true" />} onPress={toLibrary}>
              {t("Open the library")}
            </Button>
          </EmptyState>
        ) : lead === null && history.length === 0 ? (
          <EmptyState
            icon={<Download aria-hidden="true" />}
            title={t("Nothing downloading")}
            message={t("Pick a game in the library and its install shows up here.")}
          >
            <Button variant="primary" size="lg" autoFocus icon={<LibraryBig aria-hidden="true" />} onPress={toLibrary}>
              {t("Browse the library")}
            </Button>
          </EmptyState>
        ) : (
          <>
            <header className="cx-page-head">
              <h1 className="cx-page-title">{t("Downloads")}</h1>
              <QueueSummaryLine />
            </header>
            <Scroller axis="y" className="cx-column cx-dl-list">
              {lead ? (
                <DownloadHero
                  key={lead.jobId}
                  job={lead}
                  title={titleFor(lead)}
                  art={artById.get(lead.gameId) ?? null}
                  slots={slots}
                  anchor={anchor !== null && anchor.startsWith("hero:") ? anchor : null}
                  onFocusKey={onFocusKey}
                  onSlot={onSlot}
                />
              ) : (
                <section className="cx-dl-idle" data-cx-snap="" data-testid="downloads-idle">
                  <span className="cx-dl-idle-icon">
                    <Download aria-hidden="true" />
                  </span>
                  <span className="cx-dl-idle-text">
                    <span className="cx-dl-idle-title">{t("Nothing downloading")}</span>
                    <span className="cx-dl-idle-message">{t("Pick a game in the library and its install shows up here.")}</span>
                  </span>
                  <Button
                    variant="primary"
                    icon={<LibraryBig aria-hidden="true" />}
                    autoFocus={anchor === "idle:library"}
                    onFocused={() => onFocusKey("idle:library")}
                    onPress={toLibrary}
                  >
                    {t("Browse the library")}
                  </Button>
                </section>
              )}

              {queued.length > 0 && (
                <JobSection
                  title={t("Up next")}
                  count={queued.length}
                  testId="downloads-queue"
                  rows={queued.map((job) => (
                    <DownloadRow
                      key={job.jobId}
                      job={job}
                      scope="queue"
                      title={titleFor(job)}
                      art={artById.get(job.gameId) ?? null}
                      rank={rankOf(job)}
                      focusKey={`queue:${job.jobId}`}
                      anchor={anchor === `queue:${job.jobId}`}
                      onFocusKey={onFocusKey}
                      onOpen={onOpenRow}
                    />
                  ))}
                />
              )}

              {history.length > 0 && (
                <JobSection
                  title={t("History")}
                  count={history.length}
                  testId="downloads-history"
                  rows={shownHistory.map((job) => (
                    <DownloadRow
                      key={job.jobId}
                      job={job}
                      scope="history"
                      title={titleFor(job)}
                      art={artById.get(job.gameId) ?? null}
                      rank={null}
                      focusKey={`history:${job.jobId}`}
                      anchor={anchor === `history:${job.jobId}`}
                      onFocusKey={onFocusKey}
                      onOpen={onOpenRow}
                    />
                  ))}
                >
                  <div className="cx-dl-tools" data-cx-contain="x" data-cx-group="">
                    {hasMore && (
                      <Button
                        variant="secondary"
                        icon={<ChevronDown aria-hidden="true" />}
                        autoFocus={anchor === "tools:more"}
                        onFocused={() => onFocusKey("tools:more")}
                        onPress={showMore}
                        data-cx-entry=""
                        data-testid="downloads-more"
                      >
                        {tn(hiddenCount, "Show 1 more", "Show {count} more")}
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      icon={<Trash2 aria-hidden="true" />}
                      autoFocus={anchor === "tools:clear"}
                      onFocused={() => onFocusKey("tools:clear")}
                      onPress={() => void clearHistory()}
                      data-testid="downloads-clear"
                    >
                      {t("Clear history")}
                    </Button>
                  </div>
                </JobSection>
              )}
            </Scroller>
          </>
        )}
      </div>
    </Screen>
  );
}

/** A titled run of rows. The heading scrolls in with the first row. */
function JobSection({
  title,
  count,
  testId,
  rows,
  children,
}: {
  title: string;
  count: number;
  testId: string;
  rows: ReactNode[];
  /** Tools under the rows (clear history). */
  children?: ReactNode;
}) {
  const [first, ...rest] = rows;
  return (
    <section className="cx-dl-section" data-testid={testId} aria-label={title}>
      <div className="cx-dl-section-lead" data-cx-snap="">
        <h2 className="cx-dl-heading">
          {title}
          <span className="cx-dl-heading-count">{count}</span>
        </h2>
        {first}
      </div>
      {rest}
      {children}
    </section>
  );
}

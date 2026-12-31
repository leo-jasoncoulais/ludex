import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BellOff,
  Check,
  CheckCheck,
  ChevronDown,
  CircleAlert,
  CircleArrowUp,
  HardDrive,
  ListPlus,
  RefreshCw,
  Trophy,
  UserPlus,
  WifiOff,
} from "lucide-react";
import { ArtPlate } from "@/components/art/cover";
import { api } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { useAllGames, useGameUpdates } from "@/lib/hooks";
import { errorMessage } from "@/lib/http";
import { t, tn } from "@/lib/i18n";
import { qk } from "@/lib/query-keys";
import { consolePathFor } from "@/lib/console/routes";
import type { AppNotification, NotificationKind, NotificationPage } from "@/lib/types";
import { useAuth } from "@/state/auth";
import { useDownloadsActions, useHistoryJobs } from "@/state/downloads";
import { useConsole, useScreenActive } from "../core/context";
import { markFocus, resolveFocus, sameMark, type FocusEntry, type FocusMark } from "../data/downloads-focus";
import {
  buildActivity,
  dayGroupLabel,
  groupByDay,
  mergePages,
  notificationCopy,
  notificationTarget,
  notificationTime,
  notificationVerb,
  readPatch,
  type ActivityEntry,
} from "../data/notifications-model";
import { TopBar } from "../shell/top-bar";
import { Button, EmptyState, Spinner } from "../ui/controls";
import { PadGlyph } from "../ui/glyph";
import { Focusable, Screen, Scroller } from "../ui/scope";

/* --------------------------------------------------------------------------
   Notifications and activity.

   What friends did, newest first and grouped by day, then what this device
   did on its own. The list is on the left; the entry under the ring is spelled
   out in full on the right, with what A will do. A marks a notification read
   and opens what it is about when the Console has a screen for it.
   -------------------------------------------------------------------------- */

/** Same page size as the tab badge: both read one cached page. */
const PAGE_SIZE = 20;

function KindIcon({ kind }: { kind: NotificationKind }) {
  if (kind === "friend_request") return <UserPlus aria-hidden="true" />;
  if (kind === "friend_accepted") return <Check aria-hidden="true" />;
  if (kind === "friend_achievement") return <Trophy aria-hidden="true" />;
  return <ListPlus aria-hidden="true" />;
}

function ActivityIcon({ kind }: { kind: ActivityEntry["kind"] }) {
  if (kind === "update") return <CircleArrowUp aria-hidden="true" />;
  if (kind === "installed") return <HardDrive aria-hidden="true" />;
  return <CircleAlert aria-hidden="true" />;
}

export function NotificationsScreen() {
  const { nav, session, toast } = useConsole();
  const screenActive = useScreenActive();
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const enabled = session.online && Boolean(user);

  // The first page is the query the tab badge reads, so marking something
  // read here moves the badge in the same frame.
  const query = useQuery({
    queryKey: qk.notifications.bell(),
    queryFn: () => api.notifications(PAGE_SIZE),
    enabled,
    staleTime: 60_000,
    retry: false,
    refetchInterval: screenActive ? 60_000 : false,
  });
  const [older, setOlder] = useState<NotificationPage[]>([]);
  const [loadingOlder, setLoadingOlder] = useState(false);

  const first = query.data;
  const pages = useMemo(() => (first ? [first, ...older] : []), [first, older]);
  const items = useMemo(() => mergePages(pages), [pages]);
  const unread = first?.unreadCount ?? 0;
  const nextBefore = pages.length > 0 ? pages[pages.length - 1].nextBefore : null;
  const today = new Date().toDateString();
  // `today` re-cuts the groups when the screen is still open after midnight.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const groups = useMemo(() => groupByDay(items), [items, today]);

  /* -------------------------------- activity ------------------------------- */

  const history = useHistoryJobs();
  const { titleFor } = useDownloadsActions();
  const updates = useGameUpdates().data;
  const historyKey = history.map((job) => `${job.jobId}:${job.phase}`).join("|");
  const activity = useMemo(
    () => buildActivity({ updates: updates ?? [], history, titleFor }),
    // History gets a new array on every transfer tick; only its phases matter here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [updates, historyKey, titleFor],
  );

  const games = useAllGames();
  const artFor = useCallback(
    (gameId: number | null | undefined) => {
      const game = gameId ? games.data?.items.find((entry) => entry.id === gameId) : undefined;
      return game ? (game.backgroundUrl ?? game.coverUrl ?? null) : null;
    },
    [games.data],
  );

  /* --------------------------------- reading -------------------------------- */

  const olderRef = useRef(older);
  olderRef.current = older;
  const applyRead = useCallback(
    (id: number | "all") => {
      const current = queryClient.getQueryData<NotificationPage>(qk.notifications.bell());
      if (!current) return;
      const [head, ...rest] = readPatch([current, ...olderRef.current], id, new Date().toISOString());
      queryClient.setQueryData(qk.notifications.bell(), head);
      setOlder(rest);
    },
    [queryClient],
  );
  const refresh = () => queryClient.invalidateQueries({ queryKey: qk.notifications.root });
  const failed = (cause: unknown) =>
    toast({ title: t("Could not update the notifications"), description: errorMessage(cause), tone: "danger" });

  const read = useMutation({
    mutationFn: (id: number) => api.readNotification(id),
    onMutate: (id) => applyRead(id),
    onError: failed,
    onSettled: refresh,
  });
  const readAll = useMutation({
    mutationFn: () => api.readAllNotifications(),
    onMutate: () => applyRead("all"),
    onError: failed,
    onSuccess: (result) => {
      if (result.updated > 0) {
        toast({
          title: tn(result.updated, "1 notification marked as read", "{count} notifications marked as read"),
          tone: "success",
        });
      }
    },
    onSettled: refresh,
  });
  const readOne = read.mutate;

  const itemsRef = useRef(items);
  itemsRef.current = items;
  const openNotification = useCallback(
    (id: number) => {
      const item = itemsRef.current.find((entry) => entry.id === id);
      if (!item) return;
      if (item.readAt === null) readOne(item.id);
      const target = notificationTarget(item);
      if (target.kind === "game") nav.go(consolePathFor("game", { gameId: target.gameId }));
      else if (target.kind === "collection") nav.go(consolePathFor("collection", { collectionId: target.collectionId }));
    },
    [nav, readOne],
  );

  const activityRef = useRef(activity);
  activityRef.current = activity;
  const openActivity = useCallback(
    (key: string) => {
      const entry = activityRef.current.find((item) => item.key === key);
      if (!entry) return;
      if (entry.target === "downloads") nav.switchTab("downloads");
      else nav.go(consolePathFor("game", { gameId: entry.gameId }));
    },
    [nav],
  );

  const loadOlder = async () => {
    if (nextBefore === null || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const page = await queryClient.fetchQuery({
        queryKey: [...qk.notifications.root, "before", nextBefore],
        queryFn: () => api.notifications(PAGE_SIZE, nextBefore),
        staleTime: 0,
      });
      setOlder((current) => [...current, page]);
    } catch (cause) {
      toast({ title: t("Could not load older notifications"), description: errorMessage(cause), tone: "danger" });
    } finally {
      setLoadingOlder(false);
    }
  };

  /* ---------------------------------- focus --------------------------------- */

  const loading = enabled && query.isPending;
  const notice: { icon: ReactNode; title: string; message?: string; retry?: boolean } | null =
    items.length > 0
      ? null
      : query.isError
        ? { icon: <CircleAlert aria-hidden="true" />, title: t("Could not load notifications"), message: errorMessage(query.error), retry: true }
        : !enabled
          ? {
              icon: <WifiOff aria-hidden="true" />,
              title: t("Offline"),
              message: t("Notifications need a connection to the server."),
            }
          : {
              icon: <BellOff aria-hidden="true" />,
              title: t("You're all caught up"),
              message: t("Friend requests, accepted invites and friend unlocks land here."),
            };

  // Reading order: the groups re-sort by date, which is not always the id order.
  const itemKey = groups.flatMap((group) => group.items.map((item) => item.id)).join(",");
  const activityKey = activity.map((entry) => entry.key).join(",");
  const hasRetry = Boolean(notice?.retry);
  const hasMore = nextBefore !== null;
  const entries = useMemo<FocusEntry[]>(() => {
    const list: FocusEntry[] = [];
    if (hasRetry) list.push({ key: "notice:retry", jobId: null });
    for (const id of itemKey.split(",").filter(Boolean)) list.push({ key: `note:${id}`, jobId: null });
    if (hasMore) list.push({ key: "more:older", jobId: null });
    for (const key of activityKey.split(",").filter(Boolean)) list.push({ key: `activity:${key}`, jobId: null });
    return list;
  }, [hasRetry, itemKey, hasMore, activityKey]);
  const entriesRef = useRef(entries);
  entriesRef.current = entries;

  // The same rule as Downloads: when the control under the ring goes away (the
  // last page arrived, an install left the history), its neighbour inherits it.
  const [mark, setMark] = useState<FocusMark | null>(null);
  const anchor = resolveFocus(entries, mark);
  const settled = mark && anchor ? markFocus(entries, anchor) : mark;
  if (!sameMark(mark, settled)) setMark(settled);
  const onFocusKey = useCallback((key: string) => {
    const next = markFocus(entriesRef.current, key);
    setMark((current) => (sameMark(current, next) ? current : next));
  }, []);
  const [inContent, setInContent] = useState(false);

  const focusedNote =
    mark?.section === "note" ? (items.find((item) => `note:${item.id}` === mark.key) ?? null) : null;
  const focusedActivity =
    mark?.section === "activity" ? (activity.find((entry) => `activity:${entry.key}` === mark.key) ?? null) : null;
  const verb = focusedNote ? notificationVerb(focusedNote) : null;
  const confirmLabel = !inContent
    ? undefined
    : focusedNote
      ? verb === "open"
        ? t("Open")
        : verb === "read"
          ? t("Mark as read")
          : null
      : focusedActivity
        ? t("Open")
        : undefined;

  // Nothing but a sentence on screen: the ring goes to the tabs, which is right.
  const empty = notice !== null && activity.length === 0;

  useEffect(() => {
    // A page this screen appended is stale once the account changes.
    setOlder([]);
  }, [user?.id]);

  return (
    <Screen
      id="notifications"
      aria-label={t("Notifications")}
      confirmLabel={confirmLabel}
      shortcuts={{
        x:
          unread > 0 && !readAll.isPending
            ? { label: t("Mark all as read ({count})", { count: unread }), run: () => readAll.mutate() }
            : null,
      }}
    >
      <TopBar />
      <div
        className="cx-page"
        onFocus={() => setInContent(true)}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setInContent(false);
        }}
      >
        {loading ? (
          <div className="cx-empty">
            <Spinner label={t("Loading notifications…")} />
          </div>
        ) : empty && notice ? (
          <EmptyState icon={notice.icon} title={notice.title} message={notice.message}>
            {notice.retry && (
              <Button
                variant="primary"
                size="lg"
                autoFocus
                icon={<RefreshCw aria-hidden="true" />}
                onFocused={() => onFocusKey("notice:retry")}
                onPress={() => void query.refetch()}
              >
                {t("Try again")}
              </Button>
            )}
          </EmptyState>
        ) : (
          <>
            <header className="cx-page-head">
              <h1 className="cx-page-title">{t("Notifications")}</h1>
              <p className="cx-page-sub" data-testid="notifications-unread">
                {unread > 0 ? t("{count} unread", { count: unread }) : items.length > 0 ? t("All read") : ""}
              </p>
            </header>
            <div className="cx-notes">
              <Scroller axis="y" className="cx-column cx-notes-list">
                {notice && (
                  <section className="cx-note-notice" data-cx-snap="" data-testid="notifications-notice">
                    <span className="cx-note-notice-icon">{notice.icon}</span>
                    <span className="cx-note-notice-text">
                      <span className="cx-note-notice-title">{notice.title}</span>
                      {notice.message && <span className="cx-note-notice-message">{notice.message}</span>}
                    </span>
                    {notice.retry && (
                      <Button
                        icon={<RefreshCw aria-hidden="true" />}
                        autoFocus={anchor === "notice:retry"}
                        onFocused={() => onFocusKey("notice:retry")}
                        onPress={() => void query.refetch()}
                      >
                        {t("Try again")}
                      </Button>
                    )}
                  </section>
                )}

                {groups.map((group) => (
                  <NoteSection key={group.id} title={dayGroupLabel(group.id)} count={group.items.length}>
                    {group.items.map((item) => (
                      <NoteRow
                        key={item.id}
                        item={item}
                        anchor={anchor === `note:${item.id}`}
                        onFocusKey={onFocusKey}
                        onOpen={openNotification}
                      />
                    ))}
                  </NoteSection>
                ))}

                {hasMore && (
                  <div className="cx-note-more">
                    <Button
                      variant="ghost"
                      icon={loadingOlder ? <RefreshCw aria-hidden="true" /> : <ChevronDown aria-hidden="true" />}
                      autoFocus={anchor === "more:older"}
                      onFocused={() => onFocusKey("more:older")}
                      onPress={() => void loadOlder()}
                      data-testid="notifications-older"
                    >
                      {loadingOlder ? t("Loading…") : t("Show older notifications")}
                    </Button>
                  </div>
                )}

                {activity.length > 0 && (
                  <NoteSection title={t("Activity")} count={activity.length}>
                    {activity.map((entry) => (
                      <ActivityRow
                        key={entry.key}
                        entry={entry}
                        anchor={anchor === `activity:${entry.key}`}
                        onFocusKey={onFocusKey}
                        onOpen={openActivity}
                      />
                    ))}
                  </NoteSection>
                )}
              </Scroller>

              {focusedNote ? (
                <NotePreview key={`note:${focusedNote.id}`} item={focusedNote} artUrl={artFor(focusedNote.game?.id)} />
              ) : focusedActivity ? (
                <ActivityPreview key={focusedActivity.key} entry={focusedActivity} artUrl={artFor(focusedActivity.gameId)} />
              ) : (
                <div className="cx-note-preview" data-empty="true" />
              )}
            </div>
          </>
        )}
      </div>
    </Screen>
  );
}

/* ---------------------------------- rows ---------------------------------- */

/** A titled run of rows. The heading scrolls in with the first row. */
function NoteSection({ title, count, children }: { title: string; count: number; children: ReactNode[] }) {
  const [first, ...rest] = children;
  return (
    <section className="cx-dl-section" aria-label={title}>
      <div className="cx-dl-section-lead" data-cx-snap="">
        <h2 className="cx-dl-heading">
          {title}
          <span className="cx-dl-heading-count">{count}</span>
        </h2>
        {first}
      </div>
      {rest}
    </section>
  );
}

const NoteRow = memo(function NoteRow({
  item,
  anchor,
  onFocusKey,
  onOpen,
}: {
  item: AppNotification;
  anchor: boolean;
  onFocusKey: (key: string) => void;
  onOpen: (id: number) => void;
}) {
  const copy = notificationCopy(item);
  const unread = item.readAt === null;
  return (
    <Focusable
      className="cx-note"
      data-unread={unread ? "true" : undefined}
      data-kind={item.kind}
      data-testid={`notification-${item.id}`}
      aria-label={unread ? t("Unread: {title}", { title: copy.title }) : copy.title}
      autoFocus={anchor}
      onFocused={() => onFocusKey(`note:${item.id}`)}
      onPress={() => onOpen(item.id)}
    >
      <span className="cx-note-icon">
        <KindIcon kind={item.kind} />
      </span>
      <span className="cx-note-text">
        <span className="cx-note-title">{copy.title}</span>
        <span className="cx-note-detail">{copy.detail}</span>
      </span>
      <span className="cx-note-time">{notificationTime(item.createdAt)}</span>
      <span className="cx-note-dot" aria-hidden="true" />
    </Focusable>
  );
});

const ActivityRow = memo(function ActivityRow({
  entry,
  anchor,
  onFocusKey,
  onOpen,
}: {
  entry: ActivityEntry;
  anchor: boolean;
  onFocusKey: (key: string) => void;
  onOpen: (key: string) => void;
}) {
  return (
    <Focusable
      className="cx-note"
      data-activity="true"
      data-kind={entry.kind}
      data-testid={`activity-${entry.key}`}
      autoFocus={anchor}
      onFocused={() => onFocusKey(`activity:${entry.key}`)}
      onPress={() => onOpen(entry.key)}
    >
      <span className="cx-note-icon">
        <ActivityIcon kind={entry.kind} />
      </span>
      <span className="cx-note-text">
        <span className="cx-note-title">{entry.title}</span>
        <span className="cx-note-detail">{entry.detail}</span>
      </span>
      <span className="cx-note-time" />
      <span className="cx-note-dot" aria-hidden="true" />
    </Focusable>
  );
});

/* --------------------------------- preview -------------------------------- */

function Hint({ label }: { label: string }) {
  return (
    <span className="cx-hint cx-note-preview-hint">
      <PadGlyph button="a" />
      <span className="cx-hint-label">{label}</span>
    </span>
  );
}

function PreviewArt({ title, artUrl, icon, tone }: { title: string | null; artUrl: string | null; icon: ReactNode; tone?: string }) {
  if (title === null) {
    return (
      <span className="cx-note-preview-badge" data-tone={tone}>
        {icon}
      </span>
    );
  }
  return (
    <span className="cx-note-preview-art">
      <ArtPlate title={title} artUrl={artUrl} className="cx-dl-plate" />
      <span className="cx-note-preview-mark" data-tone={tone}>
        {icon}
      </span>
    </span>
  );
}

/** The notification under the ring, in full: nothing here is clipped to a line. */
function NotePreview({ item, artUrl }: { item: AppNotification; artUrl: string | null }) {
  const copy = notificationCopy(item);
  const target = notificationTarget(item);
  const verb = notificationVerb(item);
  const points = item.kind === "friend_achievement" ? (item.achievement?.points ?? null) : null;
  const collection = typeof item.payload.collectionName === "string" ? item.payload.collectionName : null;
  return (
    <aside className="cx-note-preview" data-testid="notifications-preview">
      <PreviewArt
        title={item.game?.title ?? null}
        artUrl={artUrl}
        icon={<KindIcon kind={item.kind} />}
        tone={item.kind === "friend_achievement" ? "signal" : undefined}
      />
      <p className="cx-note-preview-kicker">{copy.detail}</p>
      <h2 className="cx-note-preview-title">{copy.title}</h2>
      <p className="cx-note-preview-body">
        {[
          points !== null && points > 0 ? tn(points, "1 point", "{count} points") : null,
          formatDate(item.createdAt),
          item.readAt === null ? t("Unread") : null,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {target.kind === "game" && item.game ? (
        <Hint label={t("Open {title}", { title: item.game.title })} />
      ) : target.kind === "collection" ? (
        <Hint label={collection ? t("Open {title}", { title: collection }) : t("Open")} />
      ) : (
        <>
          {(item.kind === "friend_request" || item.kind === "friend_accepted") && (
            <p className="cx-note-preview-note">{t("Friends and requests are managed in the desktop interface.")}</p>
          )}
          {verb === "read" && <Hint label={t("Mark as read")} />}
        </>
      )}
    </aside>
  );
}

function ActivityPreview({ entry, artUrl }: { entry: ActivityEntry; artUrl: string | null }) {
  return (
    <aside className="cx-note-preview" data-testid="notifications-preview">
      <PreviewArt
        title={entry.game}
        artUrl={artUrl}
        icon={entry.kind === "installed" ? <CheckCheck aria-hidden="true" /> : <ActivityIcon kind={entry.kind} />}
        tone={entry.kind === "failed" ? "danger" : entry.kind === "installed" ? "ok" : "signal"}
      />
      <p className="cx-note-preview-kicker">{t("Activity")}</p>
      <h2 className="cx-note-preview-title">{entry.title}</h2>
      {entry.detail && <p className="cx-note-preview-body">{entry.detail}</p>}
      <Hint label={entry.target === "downloads" ? t("Open Downloads") : t("Open {title}", { title: entry.game })} />
    </aside>
  );
}

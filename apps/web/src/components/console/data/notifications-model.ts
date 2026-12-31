import { formatBytes, formatDate } from "@/lib/format";
import { formatRelativeTime, t } from "@/lib/i18n";
import type { AppNotification, GameUpdate, InstallJob, NotificationPage } from "@/lib/types";

/* --------------------------------------------------------------------------
   Notifications and activity, as data.

   The server sends four kinds of notification; the desktop bell turns each
   into a sentence and a link. The Console keeps the sentences and maps the
   links to its own screens. What has no Console screen (the friends page) is
   still shown and can be marked read: it just opens nothing.
   -------------------------------------------------------------------------- */

/** Where A leads. `none` marks the notification read and stays put. */
export type NotificationTarget =
  | { kind: "game"; gameId: number }
  | { kind: "collection"; collectionId: number }
  | { kind: "none" };

export function notificationTarget(item: AppNotification): NotificationTarget {
  switch (item.kind) {
    case "friend_achievement":
      return item.game ? { kind: "game", gameId: item.game.id } : { kind: "none" };
    case "collection_share": {
      const collectionId = item.payload.collectionId;
      return typeof collectionId === "number" && collectionId > 0 ? { kind: "collection", collectionId } : { kind: "none" };
    }
    default:
      return { kind: "none" };
  }
}

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value : null);

export interface NotificationCopy {
  /** The sentence: who did what. */
  title: string;
  /** What it is about: the game, the collection, the kind. */
  detail: string;
}

export function notificationCopy(item: AppNotification): NotificationCopy {
  const name = item.actor?.displayName ?? item.actor?.username ?? t("Someone");
  switch (item.kind) {
    case "friend_request":
      return { title: t("{name} sent you a friend request", { name }), detail: t("Friend request") };
    case "friend_accepted":
      return { title: t("{name} accepted your friend request", { name }), detail: t("Friends") };
    case "friend_achievement": {
      const achievement = item.achievement?.name ?? text(item.payload.achievementName);
      return {
        title: achievement
          ? t("{name} unlocked {achievement}", { name, achievement })
          : t("{name} unlocked an achievement", { name }),
        detail: item.game?.title ?? t("Achievement"),
      };
    }
    case "collection_share":
      return {
        title: t("{name} published {collection}", {
          name,
          collection: text(item.payload.collectionName) ?? t("a collection"),
        }),
        detail: t("Collection"),
      };
    default:
      return { title: name, detail: t("Notifications") };
  }
}

/** What A will do on this notification, for the legend. `null`: nothing left to do. */
export function notificationVerb(item: AppNotification): "open" | "read" | null {
  if (notificationTarget(item).kind !== "none") return "open";
  return item.readAt === null ? "read" : null;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** Relative while fresh ("2 hours ago"), a date once it is a week old. */
export function notificationTime(iso: string, now = Date.now()): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return "—";
  return now - then >= WEEK_MS ? formatDate(iso) : formatRelativeTime(iso, now);
}

/* --------------------------------- grouping -------------------------------- */

export type DayGroupId = "today" | "yesterday" | "earlier";

export interface DayGroup<T> {
  id: DayGroupId;
  items: T[];
}

function startOfDay(at: number): number {
  const day = new Date(at);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

/** The local calendar day an instant falls in, seen from `now`. */
export function dayGroupOf(iso: string, now = Date.now()): DayGroupId {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "earlier";
  const today = startOfDay(now);
  if (at >= today) return "today";
  // Yesterday's midnight through a calendar step, so a DST day still counts as one.
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  return at >= yesterday.getTime() ? "yesterday" : "earlier";
}

/** Newest first, split into Today / Yesterday / Earlier. Empty groups are dropped. */
export function groupByDay<T extends { createdAt: string }>(items: readonly T[], now = Date.now()): DayGroup<T>[] {
  const time = (item: T) => {
    const at = Date.parse(item.createdAt);
    return Number.isFinite(at) ? at : 0;
  };
  const sorted = [...items].sort((left, right) => time(right) - time(left));
  const groups: DayGroup<T>[] = [
    { id: "today", items: [] },
    { id: "yesterday", items: [] },
    { id: "earlier", items: [] },
  ];
  for (const item of sorted) groups.find((group) => group.id === dayGroupOf(item.createdAt, now))?.items.push(item);
  return groups.filter((group) => group.items.length > 0);
}

export function dayGroupLabel(id: DayGroupId): string {
  switch (id) {
    case "today":
      return t("Today");
    case "yesterday":
      return t("Yesterday");
    case "earlier":
      return t("Earlier");
  }
}

/* ---------------------------------- pages ---------------------------------- */

/** Pages loaded so far, as one list without repeats (a refetch can shift a page). */
export function mergePages(pages: readonly (NotificationPage | undefined)[]): AppNotification[] {
  const seen = new Set<number>();
  const items: AppNotification[] = [];
  for (const page of pages) {
    for (const item of page?.items ?? []) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      items.push(item);
    }
  }
  return items;
}

/**
 * The loaded pages after `id` (or everything) was read. Optimistic: the server
 * answer replaces it. The first page is the one the badge counts from, so its
 * `unreadCount` drops by what was cleared anywhere in the list.
 */
export function readPatch(pages: readonly NotificationPage[], id: number | "all", at: string): NotificationPage[] {
  let cleared = 0;
  const next = pages.map((page) => {
    let touched = false;
    const items = page.items.map((item) => {
      if (item.readAt !== null || (id !== "all" && item.id !== id)) return item;
      cleared += 1;
      touched = true;
      return { ...item, readAt: at };
    });
    return touched ? { ...page, items } : page;
  });
  const first = next[0];
  if (!first) return next;
  const unreadCount = id === "all" ? 0 : Math.max(0, first.unreadCount - cleared);
  if (unreadCount !== first.unreadCount) next[0] = { ...first, unreadCount };
  return next;
}

/* --------------------------------- activity -------------------------------- */

/**
 * What this device did or can do, next to what friends did: an update that is
 * waiting, an install that finished or needs attention.
 */
export interface ActivityEntry {
  key: string;
  kind: "update" | "installed" | "failed";
  gameId: number;
  /** The game, for the artwork. */
  game: string;
  /** The sentence. */
  title: string;
  detail: string;
  /** A opens the game page, or the Downloads tab when the install needs a decision. */
  target: "game" | "downloads";
}

export interface ActivityInput {
  updates: readonly GameUpdate[];
  history: readonly InstallJob[];
  titleFor: (job: InstallJob) => string;
  /** Most rows drawn; the Downloads tab has the full history. */
  limit?: number;
}

export const ACTIVITY_LIMIT = 8;

export function buildActivity({ updates, history, titleFor, limit = ACTIVITY_LIMIT }: ActivityInput): ActivityEntry[] {
  const entries: ActivityEntry[] = [];
  for (const update of updates) {
    entries.push({
      key: `update:${update.gameId}`,
      kind: "update",
      gameId: update.gameId,
      game: update.title,
      title: t("{title} has an update", { title: update.title }),
      detail: [
        update.reason === "replacedArchive" ? t("The archive was replaced on the server") : null,
        update.latestVersionLabel,
        update.archiveSize > 0 ? formatBytes(update.archiveSize) : null,
      ]
        .filter(Boolean)
        .join(" · "),
      target: "game",
    });
  }
  for (const job of history) {
    const game = titleFor(job);
    // A cancelled install is the player's own choice, not news.
    if (job.phase === "done") {
      entries.push({
        key: `job:${job.jobId}`,
        kind: "installed",
        gameId: job.gameId,
        game,
        title: t("{title} installed", { title: game }),
        detail: t("It is ready to play from the library."),
        target: "game",
      });
    } else if (job.phase === "error" || job.phase === "interrupted") {
      entries.push({
        key: `job:${job.jobId}`,
        kind: "failed",
        gameId: job.gameId,
        game,
        title:
          job.phase === "error"
            ? t("{title} failed to install", { title: game })
            : t("The install of {title} was interrupted", { title: game }),
        detail: job.message ?? t("Open Downloads to resume it."),
        target: "downloads",
      });
    }
  }
  return entries.slice(0, limit);
}

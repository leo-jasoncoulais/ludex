import { describe, expect, it } from "vitest";
import type { AppNotification, GameUpdate, NotificationPage } from "@/lib/types";
import { job } from "./downloads-testing";
import {
  buildActivity,
  dayGroupOf,
  groupByDay,
  mergePages,
  notificationCopy,
  notificationTarget,
  notificationTime,
  notificationVerb,
  readPatch,
} from "./notifications-model";

function note(id: number, over: Partial<AppNotification> = {}): AppNotification {
  return {
    id,
    kind: "friend_request",
    createdAt: "2026-03-10T12:00:00",
    readAt: null,
    actor: { id: 2, username: "jonas", displayName: "Jonas", avatarUrl: null },
    game: null,
    achievement: null,
    payload: {},
    ...over,
  };
}

const page = (items: AppNotification[], unreadCount: number, nextBefore: number | null = null): NotificationPage => ({
  items,
  unreadCount,
  nextBefore,
});

/** Local time, so the calendar-day rule is tested in whatever zone the runner uses. */
const NOW = new Date(2026, 2, 10, 15, 0, 0).getTime();
const local = (day: number, hour: number) => new Date(2026, 2, day, hour, 0, 0).toISOString();

describe("groupByDay", () => {
  it("cuts on the local calendar day, not on 24 hours", () => {
    expect(dayGroupOf(local(10, 0), NOW)).toBe("today");
    expect(dayGroupOf(local(9, 23), NOW)).toBe("yesterday");
    expect(dayGroupOf(local(9, 0), NOW)).toBe("yesterday");
    expect(dayGroupOf(local(8, 23), NOW)).toBe("earlier");
    expect(dayGroupOf("not a date", NOW)).toBe("earlier");
  });

  it("orders newest first and drops the empty groups", () => {
    const groups = groupByDay(
      [
        note(1, { createdAt: local(2, 9) }),
        note(2, { createdAt: local(10, 9) }),
        note(3, { createdAt: local(10, 14) }),
        note(4, { createdAt: local(5, 9) }),
      ],
      NOW,
    );
    expect(groups.map((group) => group.id)).toEqual(["today", "earlier"]);
    expect(groups[0].items.map((item) => item.id)).toEqual([3, 2]);
    expect(groups[1].items.map((item) => item.id)).toEqual([4, 1]);
  });

  it("keeps all three groups in order when each has something", () => {
    const groups = groupByDay(
      [note(1, { createdAt: local(1, 9) }), note(2, { createdAt: local(9, 9) }), note(3, { createdAt: local(10, 9) })],
      NOW,
    );
    expect(groups.map((group) => group.id)).toEqual(["today", "yesterday", "earlier"]);
  });
});

describe("targets", () => {
  it("opens the game of a friend's achievement", () => {
    const item = note(1, { kind: "friend_achievement", game: { id: 14, title: "Outer Wilds" } });
    expect(notificationTarget(item)).toEqual({ kind: "game", gameId: 14 });
    expect(notificationVerb(item)).toBe("open");
  });

  it("opens a shared collection when the payload names it", () => {
    expect(notificationTarget(note(1, { kind: "collection_share", payload: { collectionId: 2 } }))).toEqual({
      kind: "collection",
      collectionId: 2,
    });
    expect(notificationTarget(note(1, { kind: "collection_share", payload: { collectionId: "2" } }))).toEqual({ kind: "none" });
  });

  it("only marks friend requests read: the Console has no friends screen", () => {
    const unread = note(1, { kind: "friend_request" });
    expect(notificationTarget(unread)).toEqual({ kind: "none" });
    expect(notificationVerb(unread)).toBe("read");
    expect(notificationVerb({ ...unread, readAt: "2026-03-10T13:00:00Z" })).toBeNull();
    expect(notificationVerb(note(2, { kind: "friend_achievement" }))).toBe("read");
  });
});

describe("copy", () => {
  it("writes the sentence the desktop bell writes", () => {
    expect(notificationCopy(note(1)).title).toBe("Jonas sent you a friend request");
    expect(notificationCopy(note(1, { kind: "friend_accepted" })).title).toBe("Jonas accepted your friend request");
    expect(
      notificationCopy(
        note(1, {
          kind: "friend_achievement",
          game: { id: 14, title: "Outer Wilds" },
          achievement: { id: 1, key: "k", name: "First Steps", points: 10 },
        }),
      ),
    ).toEqual({ title: "Jonas unlocked First Steps", detail: "Outer Wilds" });
    expect(notificationCopy(note(1, { kind: "collection_share", payload: { collectionName: "Co-op" } })).title).toBe(
      "Jonas published Co-op",
    );
  });

  it("falls back when the actor or the names are missing", () => {
    expect(notificationCopy(note(1, { actor: null })).title).toBe("Someone sent you a friend request");
    expect(notificationCopy(note(1, { kind: "friend_achievement", payload: { achievementName: "Loop" } })).title).toBe(
      "Jonas unlocked Loop",
    );
    expect(notificationCopy(note(1, { kind: "friend_achievement" }))).toEqual({
      title: "Jonas unlocked an achievement",
      detail: "Achievement",
    });
    expect(notificationCopy(note(1, { kind: "collection_share" })).title).toBe("Jonas published a collection");
  });

  it("switches from a relative time to a date after a week", () => {
    const now = Date.parse("2026-03-10T12:00:00Z");
    expect(notificationTime("2026-03-10T10:00:00Z", now)).toMatch(/2/);
    expect(notificationTime("2026-03-10T10:00:00Z", now)).not.toMatch(/2026/);
    expect(notificationTime("2026-02-01T10:00:00Z", now)).toMatch(/2026/);
    expect(notificationTime("nope", now)).toBe("—");
  });
});

describe("pages", () => {
  it("merges pages without repeating a notification", () => {
    const merged = mergePages([page([note(5), note(4)], 2, 4), undefined, page([note(4), note(3)], 2)]);
    expect(merged.map((item) => item.id)).toEqual([5, 4, 3]);
  });

  it("marks one notification read and counts the badge down", () => {
    const [first] = readPatch([page([note(2), note(1)], 2)], 2, "2026-03-10T13:00:00Z");
    expect(first.items[0].readAt).toBe("2026-03-10T13:00:00Z");
    expect(first.items[1].readAt).toBeNull();
    expect(first.unreadCount).toBe(1);
  });

  it("counts the badge down when the notification sits on an older page", () => {
    const older = page([note(1)], 2);
    const [first, second] = readPatch([page([note(9, { readAt: "x" })], 2, 9), older], 1, "now");
    expect(first.unreadCount).toBe(1);
    expect(second.items[0].readAt).toBe("now");
  });

  it("leaves everything alone when the notification was already read", () => {
    const pages = [page([note(1, { readAt: "x" })], 3)];
    expect(readPatch(pages, 1, "now")[0]).toBe(pages[0]);
  });

  it("marks everything read on every page", () => {
    const [first, second] = readPatch([page([note(3), note(2)], 5, 2), page([note(1)], 5)], "all", "now");
    expect(first.unreadCount).toBe(0);
    expect([...first.items, ...second.items].every((item) => item.readAt === "now")).toBe(true);
  });
});

describe("buildActivity", () => {
  const update: GameUpdate = {
    gameId: 7,
    title: "It Takes Two",
    installedVersionId: 1,
    installedVersion: "1.0",
    latestVersionId: 2,
    latestVersionLabel: "1.1",
    archiveSize: 0,
    archiveHash: null,
    updatedAt: null,
    reason: "newVersion",
  };
  const titleFor = (entry: { jobId: string }) => `Game ${entry.jobId}`;

  it("lists updates first, then finished and failed installs", () => {
    const activity = buildActivity({
      updates: [update],
      history: [job("h1", "error", { message: "Disk full" }), job("h2", "done"), job("h3", "cancelled"), job("h4", "interrupted")],
      titleFor,
    });
    expect(activity.map((entry) => [entry.kind, entry.target])).toEqual([
      ["update", "game"],
      ["failed", "downloads"],
      ["installed", "game"],
      ["failed", "downloads"],
    ]);
    expect(activity[0]).toMatchObject({ title: "It Takes Two has an update", detail: "1.1", gameId: 7 });
    expect(activity[1]).toMatchObject({ title: "Game h1 failed to install", detail: "Disk full" });
    expect(activity[2].title).toBe("Game h2 installed");
    expect(activity[3].title).toBe("The install of Game h4 was interrupted");
  });

  it("caps the list", () => {
    const history = Array.from({ length: 12 }, (_, index) => job(`h${index}`, "done"));
    expect(buildActivity({ updates: [], history, titleFor, limit: 5 })).toHaveLength(5);
  });
});

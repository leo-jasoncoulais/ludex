// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InputProvider } from "@/lib/input/input-provider";
import { qk } from "@/lib/query-keys";
import type { AppNotification, NotificationPage } from "@/lib/types";
import { ToastProvider } from "@/state/toasts";
import { ConsoleProvider, type ConsoleApi } from "../core/context";
import { resetFocusProbe } from "../core/focus";
import { resetLegend } from "../core/legend";
import { job } from "../data/downloads-testing";
import { Legend } from "../ui/glyph";
import { NotificationsScreen } from "./notifications";

/* The screen against a hand-fed bell. Pinned here: newest first whatever the
   server order, A opens what has a destination and only marks the rest, X
   marks everything and says how many, the tab badge's query moves with it,
   and each state (loading, failed, offline, empty) says what it is. */

const server = vi.hoisted(() => ({
  notifications: vi.fn(),
  readNotification: vi.fn(),
  readAllNotifications: vi.fn(),
  history: [] as unknown[],
}));

vi.mock("@/lib/api", () => ({
  api: {
    notifications: server.notifications,
    readNotification: server.readNotification,
    readAllNotifications: server.readAllNotifications,
  },
  tokenStore: { get: () => null },
}));
vi.mock("@/state/auth", () => ({ useAuth: () => ({ user: { id: 1 } }) }));
vi.mock("@/state/downloads", () => ({
  useHistoryJobs: () => server.history,
  useDownloadsActions: () => DOWNLOAD_ACTIONS,
}));
vi.mock("@/lib/hooks", () => ({
  useAllGames: () => ({ data: undefined }),
  useGameUpdates: () => ({ data: undefined }),
}));
vi.mock("@/components/art/cover", () => ({ ArtPlate: () => null }));
vi.mock("../shell/top-bar", () => ({ TopBar: () => null }));

const DOWNLOAD_ACTIONS = { titleFor: (entry: { gameId: number }) => `Game ${entry.gameId}` };

const go = vi.fn();
const switchTab = vi.fn();
const toast = vi.fn();

function consoleApi(online: boolean): ConsoleApi {
  return {
    nav: {
      tab: "notifications",
      location: { surface: "notifications", gameId: null, collectionId: null, section: null },
      depth: 0,
      go,
      back: vi.fn(),
      switchTab,
      replace: vi.fn(),
    },
    session: { online } as ConsoleApi["session"],
    pad: { connected: true, family: "xbox", name: null, scopeOptions: {} },
    cue: vi.fn(),
    toast,
    confirm: vi.fn(),
    choose: vi.fn(),
    keyboard: vi.fn(),
    openPower: vi.fn(),
    launch: vi.fn(),
    setBackdrop: vi.fn(),
    globalShortcut: () => null,
  } as unknown as ConsoleApi;
}

function mount({ online = true }: { online?: boolean } = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <InputProvider>
          <ConsoleProvider value={consoleApi(online)}>
            <NotificationsScreen />
            <Legend />
          </ConsoleProvider>
        </InputProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
  return queryClient;
}

function key(name: string) {
  act(() => {
    fireEvent.keyDown(window, { key: name });
  });
}

function focus(testId: string) {
  act(() => {
    screen.getByTestId(testId).focus();
  });
}

const labels = () =>
  Array.from(document.querySelectorAll("[data-cx-legend] .cx-hint-label")).map((hint) => hint.textContent ?? "");
const focused = () => document.activeElement?.getAttribute("data-testid") ?? null;
const rows = () =>
  Array.from(document.querySelectorAll("[data-testid^='notification-']")).map((row) => row.getAttribute("data-testid"));

const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

function note(id: number, over: Partial<AppNotification> = {}): AppNotification {
  return {
    id,
    kind: "friend_request",
    createdAt: hoursAgo(1),
    readAt: null,
    actor: { id: 2, username: "jonas", displayName: "Jonas", avatarUrl: null },
    game: null,
    achievement: null,
    payload: {},
    ...over,
  } as AppNotification;
}

const unlock = (id: number, over: Partial<AppNotification> = {}) =>
  note(id, {
    kind: "friend_achievement",
    game: { id: 14, title: "Outer Wilds" },
    achievement: { name: "First Steps" },
    ...over,
  } as Partial<AppNotification>);

const page = (items: AppNotification[], nextBefore: number | null = null): NotificationPage => ({
  items,
  unreadCount: items.filter((item) => item.readAt === null).length,
  nextBefore,
});

/** What the server holds: reads stick, so the refetch after a mutation agrees with it. */
let inbox: AppNotification[] = [];
const unreadLeft = () => inbox.filter((item) => item.readAt === null).length;

function serve(items: AppNotification[]) {
  inbox = items;
  server.notifications.mockImplementation(() => Promise.resolve(page(inbox)));
}

beforeEach(() => {
  resetFocusProbe();
  resetLegend();
  for (const mock of [go, switchTab, toast]) mock.mockReset();
  server.notifications.mockReset();
  server.readNotification.mockReset();
  server.readAllNotifications.mockReset();
  server.readNotification.mockImplementation((id: number) => {
    inbox = inbox.map((item) => (item.id === id ? { ...item, readAt: hoursAgo(0) } : item));
    return Promise.resolve({ updated: 1, unreadCount: unreadLeft() });
  });
  server.readAllNotifications.mockImplementation(() => {
    const updated = unreadLeft();
    inbox = inbox.map((item) => ({ ...item, readAt: item.readAt ?? hoursAgo(0) }));
    return Promise.resolve({ updated, unreadCount: 0 });
  });
  server.history = [];
  inbox = [];
});
afterEach(() => cleanup());

describe("NotificationsScreen", () => {
  it("lists newest first and opens on the newest, whatever order the server used", async () => {
    // Id order and date order disagree: 3 is the oldest.
    serve([note(3, { createdAt: hoursAgo(300) }), unlock(2, { createdAt: hoursAgo(1) }), note(1, { createdAt: hoursAgo(80) })]);
    mount();
    await waitFor(() => expect(rows()).toEqual(["notification-2", "notification-1", "notification-3"]));
    await waitFor(() => expect(focused()).toBe("notification-2"));
    expect(screen.getByTestId("notifications-unread").textContent).toBe("3 unread");
    expect(labels()).toContain("Mark all as read (3)");
    expect(labels()).toContain("Open");
  });

  it("opens the game of an unlock and marks it read on the way", async () => {
    serve([unlock(2), note(1, { createdAt: hoursAgo(30) })]);
    const queryClient = mount();
    await waitFor(() => expect(focused()).toBe("notification-2"));
    key("Enter");
    expect(go).toHaveBeenCalledWith(expect.stringContaining("/game/14"));
    await waitFor(() => expect(server.readNotification).toHaveBeenCalledWith(2));
    // The badge reads this very cache entry.
    expect(queryClient.getQueryData<NotificationPage>(qk.notifications.bell())?.unreadCount).toBe(1);
  });

  it("only marks read what has nowhere to go, then offers nothing more on it", async () => {
    serve([note(1)]);
    mount();
    await waitFor(() => expect(focused()).toBe("notification-1"));
    expect(labels()).toContain("Mark as read");
    key("Enter");
    expect(go).not.toHaveBeenCalled();
    await waitFor(() => expect(server.readNotification).toHaveBeenCalledWith(1));
    await waitFor(() => expect(labels()).not.toContain("Mark as read"));
    expect(labels().some((label) => label.startsWith("Mark all as read"))).toBe(false);
    // The ring did not move.
    expect(focused()).toBe("notification-1");
  });

  it("marks everything read on X and says how many", async () => {
    serve([unlock(2), note(1, { createdAt: hoursAgo(30) })]);
    const queryClient = mount();
    await waitFor(() => expect(labels()).toContain("Mark all as read (2)"));
    key("x");
    await waitFor(() => expect(server.readAllNotifications).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "2 notifications marked as read" })),
    );
    expect(queryClient.getQueryData<NotificationPage>(qk.notifications.bell())?.unreadCount).toBe(0);
    expect(focused()).toBe("notification-2");
  });

  it("puts the read marks back when the server refuses", async () => {
    serve([note(1)]);
    server.readNotification.mockRejectedValue(new Error("nope"));
    mount();
    await waitFor(() => expect(focused()).toBe("notification-1"));
    key("Enter");
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Could not update the notifications" })),
    );
    // The refetch after the failure is the truth again.
    await waitFor(() => expect(screen.getByTestId("notifications-unread").textContent).toBe("1 unread"));
  });

  it("appends the older page under the same list", async () => {
    server.notifications.mockImplementation((_limit: number, before?: number | null) =>
      Promise.resolve(before ? page([note(1, { createdAt: hoursAgo(90) })]) : page([unlock(2)], 2)),
    );
    mount();
    await waitFor(() => expect(rows()).toEqual(["notification-2"]));
    focus("notifications-older");
    key("Enter");
    await waitFor(() => expect(rows()).toEqual(["notification-2", "notification-1"]));
    expect(server.notifications).toHaveBeenLastCalledWith(20, 2);
    // The button is gone; the ring moved to a row instead of falling off.
    expect(screen.queryByTestId("notifications-older")).toBeNull();
    await waitFor(() => expect(focused()).toMatch(/^notification-/));
  });

  it("lists finished installs as activity and opens the right place", async () => {
    server.notifications.mockResolvedValue(page([]));
    server.history = [job("j7", "done", { gameId: 7 }), job("j8", "error", { gameId: 8, message: "Disk full" })];
    mount();
    await waitFor(() => expect(screen.getByText("You're all caught up")).toBeTruthy());
    focus("activity-job:j7");
    expect(labels()).toContain("Open");
    key("Enter");
    expect(go).toHaveBeenCalledWith(expect.stringContaining("/game/7"));
    focus("activity-job:j8");
    key("Enter");
    expect(switchTab).toHaveBeenCalledWith("downloads");
  });

  it("says it is loading, then that nothing is waiting", async () => {
    let deliver: (value: NotificationPage) => void = () => {};
    server.notifications.mockReturnValue(new Promise<NotificationPage>((resolve) => (deliver = resolve)));
    mount();
    expect(screen.getByText("Loading notifications…")).toBeTruthy();
    await act(async () => {
      deliver(page([]));
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.getByText("You're all caught up")).toBeTruthy());
  });

  it("offers a retry when the bell could not be read", async () => {
    server.notifications.mockRejectedValueOnce(new Error("Server unreachable"));
    server.notifications.mockResolvedValue(page([note(1)]));
    mount();
    await waitFor(() => expect(screen.getByText("Could not load notifications")).toBeTruthy());
    expect(screen.getByText("Server unreachable")).toBeTruthy();
    await waitFor(() => expect(document.activeElement?.textContent).toContain("Try again"));
    key("Enter");
    await waitFor(() => expect(rows()).toEqual(["notification-1"]));
    await waitFor(() => expect(focused()).toBe("notification-1"));
  });

  it("does not ask the server while offline", async () => {
    mount({ online: false });
    expect(screen.getByText("Offline")).toBeTruthy();
    expect(server.notifications).not.toHaveBeenCalled();
  });
});

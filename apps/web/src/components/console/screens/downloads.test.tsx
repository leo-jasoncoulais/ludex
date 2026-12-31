// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InputProvider } from "@/lib/input/input-provider";
import type { InstallJob } from "@/lib/types";
import { ToastProvider } from "@/state/toasts";
import { ConsoleProvider, type ConsoleApi } from "../core/context";
import { resetFocusProbe } from "../core/focus";
import { resetLegend } from "../core/legend";
import { job } from "../data/downloads-testing";
import { Legend } from "../ui/glyph";
import { DownloadsScreen } from "./downloads";

/* The screen against a hand-driven queue. Pinned here: the ring opens on the
   transfer control, the legend only offers what the focused job can do, the
   shortcuts act on that job, and the ring survives the job under it leaving
   the list. jsdom has no layout, so rows are focused directly. */

const store = vi.hoisted(() => ({
  active: [] as unknown[],
  history: [] as unknown[],
  actions: {} as Record<string, unknown>,
}));

vi.mock("@/state/downloads", () => ({
  useActiveJobs: () => store.active,
  useHistoryJobs: () => store.history,
  useDownloadsActions: () => store.actions,
  useDownloadsSnapshot: () => ({ meters: {} }),
  useQueueSummary: () => ({
    activeCount: store.active.length,
    percent: 40,
    speedBps: 0,
    eta: null,
    etaSeconds: null,
    phase: null,
  }),
}));
vi.mock("@/lib/hooks", () => ({ useAllGames: () => ({ data: [] }) }));
vi.mock("@/lib/native", () => ({ isNative: () => false }));
vi.mock("@/components/art/cover", () => ({ ArtPlate: () => null }));
vi.mock("../shell/top-bar", () => ({ TopBar: () => null }));

const switchTab = vi.fn();
const go = vi.fn();
const confirm = vi.fn();
const choose = vi.fn();
const toast = vi.fn();

function consoleApi(): ConsoleApi {
  return {
    nav: {
      tab: "downloads",
      location: { surface: "downloads", gameId: null, collectionId: null, section: null },
      depth: 0,
      go,
      back: vi.fn(),
      switchTab,
      replace: vi.fn(),
    },
    session: {} as ConsoleApi["session"],
    pad: { connected: true, family: "xbox", name: null, scopeOptions: {} },
    cue: vi.fn(),
    toast,
    confirm,
    choose,
    keyboard: vi.fn(),
    openPower: vi.fn(),
    launch: vi.fn(),
    setBackdrop: vi.fn(),
    globalShortcut: () => null,
  } as unknown as ConsoleApi;
}

function tree(api: ConsoleApi, queryClient: QueryClient) {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <InputProvider>
          <ConsoleProvider value={api}>
            <DownloadsScreen />
            <Legend />
          </ConsoleProvider>
        </InputProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}

function mount() {
  const api = consoleApi();
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(tree(api, queryClient));
  return { refresh: () => view.rerender(tree(api, queryClient)) };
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

const GB = 1024 ** 3;
const running = () => job("j1", "downloading", { bytesDone: 4 * GB, bytesTotal: 10 * GB, resumable: true });
const second = () => job("j2", "queued", { bytesTotal: 2 * GB, queuePosition: 0, resumable: true });
const third = () => job("j3", "queued", { bytesTotal: 3 * GB, queuePosition: 1, resumable: true });
const failed = () => job("j9", "error", { bytesDone: GB, bytesTotal: 4 * GB, message: "Disk full" });

function setQueue(active: InstallJob[], history: InstallJob[]) {
  store.active = active;
  store.history = history;
}

beforeEach(() => {
  resetFocusProbe();
  resetLegend();
  for (const mock of [switchTab, go, confirm, choose, toast]) mock.mockReset();
  store.actions = {
    available: true,
    pause: vi.fn(() => Promise.resolve()),
    resume: vi.fn(() => Promise.resolve()),
    cancel: vi.fn(() => Promise.resolve()),
    retryAsDownload: vi.fn(() => Promise.resolve()),
    retryStream: vi.fn(() => Promise.resolve()),
    retryNow: vi.fn(() => Promise.resolve()),
    checkSpace: vi.fn(() => Promise.resolve()),
    reorder: vi.fn(() => Promise.resolve()),
    remove: vi.fn(() => Promise.resolve()),
    clearHistory: vi.fn(() => Promise.resolve(0)),
    openFolder: vi.fn(() => Promise.resolve()),
    titleFor: (entry: InstallJob) => `Game ${entry.gameId}`,
  };
  setQueue([running(), second(), third()], [failed()]);
});
afterEach(() => cleanup());

describe("DownloadsScreen", () => {
  it("opens on the transfer control of the running install", () => {
    mount();
    expect(focused()).toBe("downloads-hero-toggle");
    expect(screen.getByTestId("downloads-hero").textContent).toContain("Game 1");
    expect(labels()).toContain("Pause");
    // Cancel is there, and it is not where the ring starts.
    expect(screen.getByTestId("downloads-hero-cancel")).toBeTruthy();
  });

  it("offers on a row only what that job can do, and does it", () => {
    mount();
    focus("downloads-row-j2");
    expect(labels()).toContain("Options");
    expect(labels()).toContain("Pause");
    // First in line: nothing to overtake.
    expect(labels()).toContain("Move down");
    expect(labels()).not.toContain("Move up");

    key("x");
    expect(store.actions.pause).toHaveBeenCalledWith("j2");
    key("PageDown");
    expect(store.actions.reorder).toHaveBeenCalledWith("j2", "down");
    key("PageUp");
    expect(store.actions.reorder).toHaveBeenCalledTimes(1);

    focus("downloads-row-j3");
    expect(labels()).toContain("Move up");
    expect(labels()).not.toContain("Move down");

    focus("downloads-row-j9");
    expect(labels()).not.toContain("Move up");
    expect(labels()).not.toContain("Pause");
  });

  it("opens the job's sheet on A and asks before cancelling", async () => {
    choose.mockResolvedValue("cancel");
    confirm.mockResolvedValue(true);
    mount();
    focus("downloads-row-j2");
    key("Enter");
    await waitFor(() => expect(store.actions.cancel).toHaveBeenCalledWith("j2"));
    const sheet = choose.mock.calls[0][0] as { title: string; options: { value: string }[] };
    expect(sheet.title).toBe("Game 2");
    expect(sheet.options.map((option) => option.value)).toEqual(["pause", "moveDown", "openGame", "cancel"]);
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ danger: true, cancelLabel: "Keep installing" }));
  });

  it("leaves the job alone when the cancel is declined", async () => {
    choose.mockResolvedValue("cancel");
    confirm.mockResolvedValue(false);
    mount();
    focus("downloads-row-j2");
    key("Enter");
    await waitFor(() => expect(confirm).toHaveBeenCalled());
    expect(store.actions.cancel).not.toHaveBeenCalled();
  });

  it("refuses an action the job no longer allows", async () => {
    // The sheet was opened on a queued job; it finished before the pick.
    let pick: (value: string) => void = () => {};
    choose.mockReturnValue(new Promise<string>((resolve) => (pick = resolve)));
    const view = mount();
    focus("downloads-row-j2");
    key("Enter");
    setQueue([running(), third()], [job("j2", "done", { bytesDone: 2 * GB, bytesTotal: 2 * GB }), failed()]);
    view.refresh();
    await act(async () => {
      pick("pause");
      await Promise.resolve();
    });
    expect(store.actions.pause).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Not available" }));
  });

  it("hands the ring to the next row when the focused job leaves the queue", async () => {
    const view = mount();
    focus("downloads-row-j2");
    setQueue([running(), third()], [job("j2", "done", { bytesDone: 2 * GB, bytesTotal: 2 * GB }), failed()]);
    view.refresh();
    await waitFor(() => expect(focused()).toBe("downloads-row-j3"));
    expect(labels()).toContain("Options");
  });

  it("follows a paused install from the hero into the queue", async () => {
    const view = mount();
    expect(focused()).toBe("downloads-hero-toggle");
    setQueue([second(), third(), job("j1", "paused", { bytesDone: 4 * GB, bytesTotal: 10 * GB, resumable: true })], [failed()]);
    view.refresh();
    await waitFor(() => expect(focused()).toBe("downloads-row-j1"));
    expect(labels()).toContain("Resume");
  });

  it("starts on the first button of the next install when the running one is gone", async () => {
    const view = mount();
    focus("downloads-hero-cancel");
    setQueue([second(), third()], [job("j1", "cancelled", { bytesDone: 4 * GB, bytesTotal: 10 * GB }), failed()]);
    view.refresh();
    await waitFor(() => expect(focused()).toBe("downloads-hero-toggle"));
    expect(screen.getByTestId("downloads-hero").textContent).toContain("Game 2");
  });

  it("clears the history after a confirmation and drops the rows it reported", async () => {
    setQueue([], [failed()]);
    confirm.mockResolvedValue(true);
    (store.actions.clearHistory as ReturnType<typeof vi.fn>).mockResolvedValue(1);
    mount();
    focus("downloads-clear");
    key("Enter");
    await waitFor(() => expect(store.actions.clearHistory).toHaveBeenCalled());
    // The store still hands out the same row; the screen does not show it.
    await waitFor(() => expect(screen.queryByTestId("downloads-row-j9")).toBeNull());
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: "Finished downloads cleared" }));
    expect(screen.getByText("Nothing downloading")).toBeTruthy();
  });

  it("shows a long history a screenful at a time and moves the ring into what it reveals", async () => {
    const many = Array.from({ length: 30 }, (_, index) =>
      job(`h${index + 1}`, "done", { gameId: 100 + index, bytesDone: GB, bytesTotal: GB }),
    );
    setQueue([], many);
    mount();
    const rows = () => document.querySelectorAll("[data-job-id][data-scope='history']").length;
    expect(rows()).toBe(12);
    expect(screen.getByTestId("downloads-more").textContent).toContain("Show 18 more");
    focus("downloads-more");
    key("Enter");
    await waitFor(() => expect(rows()).toBe(24));
    expect(focused()).toBe("downloads-row-h13");
    expect(screen.getByTestId("downloads-more").textContent).toContain("Show 6 more");
    focus("downloads-more");
    key("Enter");
    await waitFor(() => expect(rows()).toBe(30));
    expect(screen.queryByTestId("downloads-more")).toBeNull();
    expect(focused()).toBe("downloads-row-h25");
  });

  it("sends an empty queue to the library", () => {
    setQueue([], []);
    mount();
    expect(screen.getByText("Nothing downloading")).toBeTruthy();
    expect(document.activeElement?.textContent).toContain("Browse the library");
    key("Enter");
    expect(switchTab).toHaveBeenCalledWith("library");
  });

  it("says so where installs only exist on the desktop", () => {
    store.actions = { ...store.actions, available: false };
    setQueue([], []);
    mount();
    expect(screen.getByText("Downloads live on the desktop")).toBeTruthy();
    expect(screen.queryByTestId("downloads-hero")).toBeNull();
  });
});

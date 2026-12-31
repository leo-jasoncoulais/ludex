// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InputProvider } from "@/lib/input/input-provider";
import type { GameList, GameListQuery, GameSummary } from "@/lib/types";
import { ToastProvider } from "@/state/toasts";
import { ConsoleProvider, type ConsoleApi } from "../core/context";
import { resetFocusProbe } from "../core/focus";
import { resetLegend } from "../core/legend";
import { RECENT_SEARCHES_STORAGE_KEY } from "../data/library-search";
import { Legend } from "../ui/glyph";
import { SearchScreen } from "./search";

/* jsdom has no layout, so the ring walks in DOM order. Pinned here: the query
   is typed by the on-screen keys and by a real keyboard, the server is asked
   once the thumb rests, A on a result opens the game and remembers the
   search, and the legend says what the buttons do. */

function game(id: number, title: string): GameSummary {
  return {
    id,
    title,
    sortTitle: title.toLowerCase(),
    releaseDate: null,
    coverUrl: null,
    backgroundUrl: null,
    rating: null,
    genres: [],
    earlyAccess: false,
    versionCount: 1,
    totalSize: 0,
    state: "unplayed" as GameSummary["state"],
    minutesPlayed: 0,
    bookmarked: false,
    lastPlayedAt: null,
    maxPlayers: null,
  };
}

const GAMES = [game(1, "Doom"), game(2, "Doom Eternal"), game(3, "Quake")];

const listGames = vi.hoisted(() => vi.fn());
vi.mock("@/lib/api", () => ({
  api: { listGames, controllerProfiles: () => Promise.resolve([]) },
  tokenStore: { get: () => null },
}));
vi.mock("@/lib/hooks", () => ({ useInstalledMap: () => new Map(), useUpdateMap: () => new Map() }));
vi.mock("@/state/downloads", () => ({ useJob: () => undefined }));

function key(name: string) {
  act(() => {
    fireEvent.keyDown(window, { key: name });
  });
}

const go = vi.fn();
const keyboard = vi.fn();

function consoleApi(family: ConsoleApi["pad"]["family"]): ConsoleApi {
  return {
    nav: {
      tab: "library",
      location: { surface: "search", gameId: null, collectionId: null, section: null },
      depth: 1,
      go,
      back: vi.fn(),
      switchTab: vi.fn(),
      replace: vi.fn(),
    },
    session: {} as ConsoleApi["session"],
    pad: { connected: family !== "keyboard", family, name: null, scopeOptions: {} },
    cue: vi.fn(),
    toast: vi.fn(),
    confirm: vi.fn(),
    choose: vi.fn(),
    keyboard,
    openPower: vi.fn(),
    launch: vi.fn(),
    setBackdrop: vi.fn(),
    globalShortcut: () => null,
  } as ConsoleApi;
}

function mount(family: ConsoleApi["pad"]["family"] = "xbox") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <InputProvider>
          <ConsoleProvider value={consoleApi(family)}>
            <SearchScreen />
            <Legend />
          </ConsoleProvider>
        </InputProvider>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

const field = () => screen.getByTestId("search-field");
const labels = () =>
  Array.from(document.querySelectorAll("[data-cx-legend] .cx-hint-label")).map((hint) => hint.textContent ?? "");
const focusedKey = () => document.activeElement?.getAttribute("data-search-key") ?? null;
const focusedGame = () => document.activeElement?.getAttribute("data-game-id") ?? null;

beforeEach(() => {
  resetFocusProbe();
  resetLegend();
  window.localStorage.clear();
  go.mockReset();
  keyboard.mockReset();
  listGames.mockReset();
  listGames.mockImplementation((query: GameListQuery): Promise<GameList> => {
    const q = (query.q ?? "").toLowerCase();
    const items = GAMES.filter((item) => item.title.toLowerCase().includes(q));
    return Promise.resolve({ items, total: items.length, page: 1, limit: query.limit ?? 60 });
  });
});
afterEach(() => cleanup());

describe("SearchScreen", () => {
  it("opens on the keys and types with A", () => {
    mount();
    expect(focusedKey()).toBe("a");
    key("ArrowRight");
    key("ArrowRight");
    key("ArrowRight");
    expect(focusedKey()).toBe("d");
    key("Enter");
    expect(field().textContent).toContain("d");
    expect(labels()).toEqual(["Menu", "Delete", "Space", "Back", "Type"]);
  });

  it("asks the server once the query rests, and opens a result", async () => {
    mount();
    for (const char of "doom") key(char);
    expect(field().textContent).toContain("doom");
    await waitFor(() => expect(screen.getByTestId("search-count").textContent).toBe("2 games"));
    // Four letters, one request: the debounce swallowed the first three.
    expect(listGames).toHaveBeenCalledTimes(1);
    expect(listGames).toHaveBeenCalledWith(expect.objectContaining({ q: "doom" }));

    // After typing on a real keyboard, Enter goes to the results instead of
    // pressing the on-screen key the ring was left on.
    expect(focusedKey()).toBe("a");
    expect(labels().at(-1)).toBe("Results");
    key("Enter");
    expect(field().textContent).toContain("doom");
    expect(field().textContent).not.toContain("dooma");
    expect(focusedGame()).toBe("1");
    expect(labels().at(-1)).toBe("Details");
    key("ArrowRight");
    key("Enter");
    expect(go).toHaveBeenCalledExactlyOnceWith("/console/game/2");
    expect(JSON.parse(window.localStorage.getItem(RECENT_SEARCHES_STORAGE_KEY) ?? "[]")).toEqual(["doom"]);
  });

  it("deletes with Backspace and never leaves the screen for it", async () => {
    mount();
    for (const char of "qu") key(char);
    key("Backspace");
    expect(field().textContent).toContain("q");
    key("Backspace");
    key("Backspace");
    expect(field().textContent).toContain("Type a title");
    await waitFor(() => expect(screen.queryByTestId("search-count")).toBeNull());
  });

  it("says so when nothing matches", async () => {
    mount();
    for (const char of "zz") key(char);
    await waitFor(() => expect(screen.getByText("No games match")).toBeTruthy());
  });

  it("offers recent searches while the field is empty", async () => {
    window.localStorage.setItem(RECENT_SEARCHES_STORAGE_KEY, JSON.stringify(["quake", "doom"]));
    mount();
    expect(screen.getByText("Recent searches")).toBeTruthy();
    act(() => {
      fireEvent.click(screen.getByTestId("search-recent-0"));
    });
    expect(field().textContent).toContain("quake");
    await waitFor(() => expect(screen.getByTestId("search-count").textContent).toBe("1 game"));
    expect(listGames).toHaveBeenCalledWith(expect.objectContaining({ q: "quake" }));
  });

  it("forgets recent searches on request", () => {
    window.localStorage.setItem(RECENT_SEARCHES_STORAGE_KEY, JSON.stringify(["quake"]));
    mount();
    act(() => {
      fireEvent.click(screen.getByTestId("search-recent-clear"));
    });
    expect(screen.queryByText("Recent searches")).toBeNull();
    expect(JSON.parse(window.localStorage.getItem(RECENT_SEARCHES_STORAGE_KEY) ?? "null")).toEqual([]);
  });

  it("does not promise X and Y as buttons to someone typing on a keyboard", () => {
    mount("keyboard");
    expect(labels()).toEqual(["Menu", "Back", "Type"]);
  });

  it("opens the full keyboard from the field", async () => {
    keyboard.mockResolvedValue("Half-Life");
    mount();
    key("ArrowUp");
    expect(document.activeElement).toBe(field());
    expect(labels().at(-1)).toBe("Keyboard");
    key("Enter");
    expect(keyboard).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(field().textContent).toContain("Half-Life"));
  });

  it("shows the error and retries", async () => {
    listGames.mockRejectedValueOnce(new Error("offline"));
    mount();
    for (const char of "doom") key(char);
    await waitFor(() => expect(screen.getByTestId("search-retry")).toBeTruthy());
    act(() => {
      fireEvent.click(screen.getByTestId("search-retry"));
    });
    await waitFor(() => expect(screen.getByTestId("search-count").textContent).toBe("2 games"));
  });
});

// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InputProvider } from "@/lib/input/input-provider";
import type { GameSummary } from "@/lib/types";
import { ToastProvider } from "@/state/toasts";
import { resetFocusProbe } from "../../core/focus";
import { resetLegend } from "../../core/legend";
import { FocusScope, Scroller } from "../../ui/scope";
import { GameGrid, type GameGridHandle } from "./game-grid";

/* jsdom has no layout: the grid keeps its seven-column fallback and the ring
   walks in DOM order. What is pinned here is the windowing contract: a huge
   library renders a handful of rows, and the ring can still reach any tile. */

vi.mock("@/state/downloads", () => ({ useJob: () => undefined }));

function game(id: number, over: Partial<GameSummary> = {}): GameSummary {
  return {
    id,
    title: `Game ${id}`,
    sortTitle: `game ${id}`,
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
    ...over,
  };
}

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const library = (count: number) => Array.from({ length: count }, (_, index) => game(index + 1));
const NONE: ReadonlySet<number> = new Set();

function key(name: string) {
  act(() => {
    fireEvent.keyDown(window, { key: name });
  });
}

function mount(props: Partial<React.ComponentProps<typeof GameGrid>> & { games: GameSummary[] }) {
  const handle = createRef<GameGridHandle>();
  const onOpen = vi.fn();
  const onFocusGame = vi.fn();
  const view = (next: typeof props) => (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <InputProvider>
        <FocusScope id="grid-test" onBack={null}>
          <Scroller axis="y" align="start">
            <GameGrid installed={NONE} updates={NONE} autoFocus onOpen={onOpen} onFocusGame={onFocusGame} handleRef={handle} {...next} />
          </Scroller>
        </FocusScope>
        </InputProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
  const result = render(view(props));
  return { ...result, handle, onOpen, onFocusGame, rerender: (next: typeof props) => result.rerender(view(next)) };
}

const tiles = () => Array.from(document.querySelectorAll<HTMLElement>("[data-game-id]"));
const focusedId = () => Number(document.activeElement?.getAttribute("data-game-id"));

beforeEach(() => {
  resetFocusProbe();
  resetLegend();
});
afterEach(() => cleanup());

describe("GameGrid", () => {
  it("renders a handful of rows of a five-thousand-game library", () => {
    mount({ games: library(5000) });
    expect(tiles().length).toBeGreaterThan(0);
    expect(tiles().length).toBeLessThanOrEqual(7 * 7);
    expect(document.querySelectorAll(".cx-grid-row").length).toBeLessThanOrEqual(7);
  });

  it("opens on the first tile and reports the ring", () => {
    const { onFocusGame } = mount({ games: library(100) });
    expect(focusedId()).toBe(1);
    key("ArrowRight");
    expect(focusedId()).toBe(2);
    expect(onFocusGame).toHaveBeenLastCalledWith(expect.objectContaining({ id: 2 }), 1, 0);
  });

  it("opens the focused game on A", () => {
    const { onOpen } = mount({ games: library(20) });
    key("ArrowRight");
    key("Enter");
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: 2 }));
  });

  it("pages down and up in the same column, and keeps the target rendered", () => {
    const { handle } = mount({ games: library(5000) });
    key("ArrowRight");
    key("ArrowRight");
    expect(focusedId()).toBe(3);
    let moved = false;
    act(() => {
      moved = handle.current?.page(1) ?? false;
    });
    expect(moved).toBe(true);
    // Two rows of seven further down, same column.
    expect(focusedId()).toBe(17);
    for (let jump = 0; jump < 40; jump += 1) {
      act(() => {
        handle.current?.page(1);
      });
    }
    expect(focusedId()).toBe(17 + 40 * 14);
    expect(document.activeElement?.isConnected).toBe(true);
    expect(tiles().length).toBeLessThanOrEqual(7 * 10);
    act(() => {
      handle.current?.page(-1);
    });
    expect(focusedId()).toBe(17 + 39 * 14);
  });

  it("does not move past the ends", () => {
    const { handle } = mount({ games: library(10) });
    let moved = true;
    act(() => {
      moved = handle.current?.page(-1) ?? true;
    });
    expect(moved).toBe(false);
    act(() => {
      handle.current?.page(1);
    });
    // Ten games on seven columns: the short last row ends on the last tile.
    expect(focusedId()).toBe(8);
    act(() => {
      moved = handle.current?.page(1) ?? true;
    });
    expect(moved).toBe(false);
  });

  it("reaches any tile by index, however far", () => {
    const { handle } = mount({ games: library(5000) });
    act(() => {
      handle.current?.focusIndex(4321);
    });
    expect(focusedId()).toBe(4322);
    act(() => {
      handle.current?.focusIndex(0);
    });
    expect(focusedId()).toBe(1);
  });

  it("asks for more games when the rendered rows reach the end", () => {
    const onNearEnd = vi.fn();
    const { handle } = mount({ games: library(400), onNearEnd });
    expect(onNearEnd).not.toHaveBeenCalled();
    act(() => {
      handle.current?.focusIndex(399);
    });
    expect(onNearEnd).toHaveBeenCalled();
  });

  it("goes back to the first tile when the list is re-cut", () => {
    const games = library(300);
    const { handle, rerender } = mount({ games, resetKey: "all" });
    act(() => {
      handle.current?.focusIndex(250);
    });
    expect(focusedId()).toBe(251);
    rerender({ games: games.filter((item) => item.id % 2 === 0), resetKey: "even" });
    // The old tile is gone; the screen falls back to the new first tile.
    expect(document.querySelector("[data-cx-autofocus]")?.getAttribute("data-game-id")).toBe("2");
    expect(tiles()[0]?.getAttribute("data-game-id")).toBe("2");
  });

  it("marks installed, updatable, favourite and ticked games", () => {
    mount({
      games: [game(1), game(2), game(3, { bookmarked: true }), game(4)],
      installed: new Set([1, 2]),
      updates: new Set([2]),
    });
    const badges = (id: number) =>
      Array.from(document.querySelectorAll(`[data-game-id="${id}"] [data-badge]`)).map((badge) => badge.getAttribute("data-badge"));
    expect(badges(1)).toEqual(["installed"]);
    expect(badges(2)).toEqual(["update"]);
    expect(badges(3)).toEqual(["favourite"]);
    expect(badges(4)).toEqual([]);
    cleanup();
    mount({ games: [game(1), game(2)], installed: new Set([1]), marked: new Set([2]) });
    expect(badges(1)).toEqual([]);
    expect(badges(2)).toEqual(["marked"]);
  });
});

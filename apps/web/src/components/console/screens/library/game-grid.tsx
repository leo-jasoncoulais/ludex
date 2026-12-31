import {
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";
import { flushSync } from "react-dom";
import { Check, CircleArrowUp, HardDrive, Star } from "lucide-react";
import { cn } from "@/lib/cn";
import { jobPercent } from "@/lib/install-action";
import type { GameSummary } from "@/lib/types";
import { useJob } from "@/state/downloads";
import { focusElement, setTrackPosition, trackPosition } from "../../core/focus";
import {
  clampIndex,
  measureGrid,
  nearEnd,
  pageTarget,
  rowCount,
  rowOf,
  rowsPerPage,
  windowRows,
} from "../../data/library-grid";
import { GameTile } from "../../ui/tile";

/* --------------------------------------------------------------------------
   The poster grid: the Library, a collection and the search results.

   It is windowed. The grid is as tall as all of its rows, but only the rows on
   screen (plus an overscan) and the row under the ring exist in the DOM, so a
   library of thousands costs the same as one of fifty. Rows are positioned
   absolutely inside the kit's transform track; the kit scrolls, this component
   only decides which rows are there.

   Put it inside a `Scroller axis="y" align="start"`. Every row but the first
   is a snap block, so the focused row is pinned under the top edge; the first
   row leaves the snap to whatever wraps the grid (a header that scrolls away).
   -------------------------------------------------------------------------- */

/** Layout constants, in console units. They mirror `.cx-grid` in the CSS. */
const GAP = 24;
const COPY = 124;
const DEFAULT_MIN_TILE = 210;

export interface GameGridHandle {
  /** LT/RT: move the ring one screen up or down. `false` when it could not move. */
  page: (direction: -1 | 1) => boolean;
  /** Put the ring on a tile by position. */
  focusIndex: (index: number) => boolean;
}

export interface GameGridProps {
  games: readonly GameSummary[];
  installed: ReadonlySet<number>;
  updates: ReadonlySet<number>;
  onOpen: (game: GameSummary) => void;
  /** The ring landed on a tile. `row` is 0 for the first row. */
  onFocusGame?: (game: GameSummary, index: number, row: number) => void;
  /** The remembered tile is where the screen opens (and where the ring returns). */
  autoFocus?: boolean;
  /** The rendered rows are close to the end of `games`: fetch the next page. */
  onNearEnd?: () => void;
  /** Games ticked in a picker; the tick replaces the state badges. */
  marked?: ReadonlySet<number>;
  /** Second line under the focused title. */
  caption?: (game: GameSummary, installed: boolean) => string | null;
  /** Smallest tile width, console units. The column count follows from it. */
  minTile?: number;
  /** A new value sends the ring's memory back to the first tile (new filter, new query). */
  resetKey?: string;
  handleRef?: Ref<GameGridHandle>;
  "aria-label"?: string;
}

interface Layout {
  columns: number;
  /** Row pitch, px. */
  pitch: number;
  /** Height of the scroller viewport, px. */
  viewport: number;
  /** Distance from the top of the track to the top of the grid, px. */
  top: number;
  /** False until a real measurement arrived (and under jsdom, always). */
  measured: boolean;
}

function fallbackLayout(minTile: number): Layout {
  const base = measureGrid({ width: 0, unit: 0, minTile, gap: GAP, copy: COPY });
  return { columns: base.columns, pitch: base.pitch, viewport: 0, top: 0, measured: false };
}

export const GameGrid = memo(function GameGrid({
  games,
  installed,
  updates,
  onOpen,
  onFocusGame,
  autoFocus = false,
  onNearEnd,
  marked,
  caption,
  minTile = DEFAULT_MIN_TILE,
  resetKey,
  handleRef,
  "aria-label": ariaLabel,
}: GameGridProps) {
  const gridRef = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<Layout>(() => fallbackLayout(minTile));
  const [focusIndex, setFocusIndex] = useState(0);
  const [scrollRow, setScrollRow] = useState(0);
  const count = games.length;

  // A new list (filter, query) forgets the old position during render, so the
  // first paint of the new list is already windowed around its first row.
  const [seenKey, setSeenKey] = useState(resetKey);
  if (seenKey !== resetKey) {
    setSeenKey(resetKey);
    setFocusIndex(0);
    setScrollRow(0);
  }

  /* ------------------------------- measuring ------------------------------ */

  const measure = useCallback(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const width = grid.clientWidth;
    // A hidden screen (the keep-alive stack) has no boxes: keep the last layout.
    if (width <= 0) return;
    const track = grid.closest<HTMLElement>("[data-cx-track]");
    const viewport = track?.parentElement ?? null;
    const unit = Number.parseFloat(getComputedStyle(grid).columnGap) / GAP;
    const base = measureGrid({ width, unit, minTile, gap: GAP, copy: COPY });
    const top = track ? grid.getBoundingClientRect().top - track.getBoundingClientRect().top : 0;
    const next: Layout = {
      columns: base.columns,
      pitch: Math.round(base.pitch * 100) / 100,
      viewport: viewport?.clientHeight ?? 0,
      top: Math.round(top),
      measured: true,
    };
    setLayout((current) =>
      current.columns === next.columns &&
      current.pitch === next.pitch &&
      current.viewport === next.viewport &&
      current.top === next.top &&
      current.measured
        ? current
        : next,
    );
  }, [minTile]);

  useLayoutEffect(() => {
    measure();
    const grid = gridRef.current;
    if (!grid || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    const track = grid.closest<HTMLElement>("[data-cx-track]");
    if (track?.parentElement) observer.observe(track.parentElement);
    // What sits above the grid (a header, a filter strip) can change height.
    if (grid.parentElement) observer.observe(grid.parentElement);
    return () => observer.disconnect();
  }, [measure]);

  // Follow the track: the kit writes its position on the track element.
  const { pitch, top } = layout;
  useEffect(() => {
    const track = gridRef.current?.closest<HTMLElement>("[data-cx-track]");
    if (!track || typeof MutationObserver === "undefined") return;
    const read = () => {
      const row = pitch > 0 ? Math.floor(Math.max(0, trackPosition(track) - top) / pitch) : 0;
      setScrollRow((current) => (current === row ? current : row));
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(track, { attributes: true, attributeFilter: ["data-cx-offset"] });
    return () => observer.disconnect();
  }, [pitch, top]);

  // A new list starts at the top, unless the ring is in the grid (a refetch
  // under the player's thumb must not move the screen).
  const firstKey = useRef(resetKey);
  useLayoutEffect(() => {
    if (firstKey.current === resetKey) return;
    firstKey.current = resetKey;
    const grid = gridRef.current;
    const track = grid?.closest<HTMLElement>("[data-cx-track]");
    if (!grid || !track || grid.contains(document.activeElement)) return;
    setTrackPosition(track, 0, true);
  }, [resetKey]);

  /* -------------------------------- window -------------------------------- */

  const { columns, viewport } = layout;
  const rows = rowCount(count, columns);
  const anchor = clampIndex(focusIndex, count);
  const focusRow = rowOf(anchor, columns);
  const pageRows = rowsPerPage(viewport, pitch);
  const rendered = useMemo(
    () => windowRows({ rows, focusRow, scrollRow, pageRows }),
    [rows, focusRow, scrollRow, pageRows],
  );

  const lastRendered = rendered.length > 0 ? rendered[rendered.length - 1] : 0;
  useEffect(() => {
    if (onNearEnd && nearEnd({ lastRenderedRow: lastRendered, rows })) onNearEnd();
  }, [onNearEnd, lastRendered, rows]);

  /* --------------------------------- focus -------------------------------- */

  const gamesRef = useRef(games);
  gamesRef.current = games;
  const columnsRef = useRef(columns);
  columnsRef.current = columns;
  const focusGameRef = useRef(onFocusGame);
  focusGameRef.current = onFocusGame;

  const handleFocus = useCallback((index: number) => {
    setFocusIndex(index);
    const game = gamesRef.current[index];
    if (game) focusGameRef.current?.(game, index, rowOf(index, columnsRef.current));
  }, []);

  // The list changed under the ring (a refetch added a game before it): the
  // remembered position follows the game, not the slot.
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (!(focused instanceof HTMLElement) || !gridRef.current?.contains(focused)) return;
    const id = Number(focused.dataset.gameId);
    const index = games.findIndex((game) => game.id === id);
    if (index >= 0) setFocusIndex((current) => (current === index ? current : index));
  }, [games]);

  const focusAt = useCallback((index: number): boolean => {
    const grid = gridRef.current;
    const game = gamesRef.current[index];
    if (!grid || !game) return false;
    const find = () => grid.querySelector<HTMLElement>(`[data-game-id="${game.id}"]`);
    let target = find();
    if (!target) {
      // The row is outside the window: bring it in first, then take the ring.
      flushSync(() => setFocusIndex(index));
      target = find();
    }
    return focusElement(target);
  }, []);

  useImperativeHandle(
    handleRef,
    () => ({
      page: (direction) => {
        const grid = gridRef.current;
        if (!grid || count === 0) return false;
        // From outside the grid a page jump first comes back to the remembered tile.
        if (!grid.contains(document.activeElement)) return focusAt(anchor);
        const target = pageTarget({ index: anchor, count, columns, pageRows, direction });
        if (target === anchor) return false;
        return focusAt(target);
      },
      focusIndex: (index) => focusAt(clampIndex(index, count)),
    }),
    [anchor, count, columns, pageRows, focusAt],
  );

  return (
    <div
      ref={gridRef}
      className="cx-grid"
      role="group"
      aria-label={ariaLabel}
      data-cx-group=""
      data-cx-grid=""
      data-columns={columns}
      style={{ height: layout.measured ? Math.ceil(rows * pitch) : undefined }}
    >
      {rendered.map((row) => (
        <div
          key={row}
          className="cx-grid-row"
          data-cx-snap={row > 0 ? "" : undefined}
          data-row={row}
          style={{
            gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
            top: layout.measured ? row * pitch : undefined,
            height: layout.measured ? pitch : undefined,
          }}
        >
          {games.slice(row * columns, (row + 1) * columns).map((game, column) => {
            const index = row * columns + column;
            return (
              <GridTile
                key={game.id}
                game={game}
                index={index}
                installed={installed.has(game.id)}
                update={updates.has(game.id)}
                marked={marked ? marked.has(game.id) : null}
                end={columns >= 4 && column >= columns - 2}
                anchor={autoFocus && index === anchor}
                caption={caption}
                onOpen={onOpen}
                onFocus={handleFocus}
              />
            );
          })}
        </div>
      ))}
    </div>
  );
});

const GridTile = memo(function GridTile({
  game,
  index,
  installed,
  update,
  marked,
  end,
  anchor,
  caption,
  onOpen,
  onFocus,
}: {
  game: GameSummary;
  index: number;
  installed: boolean;
  update: boolean;
  /** `null` outside a picker. */
  marked: boolean | null;
  /** In the last columns: the title grows towards the left so it stays on the glass. */
  end: boolean;
  anchor: boolean;
  caption?: (game: GameSummary, installed: boolean) => string | null;
  onOpen: (game: GameSummary) => void;
  onFocus: (index: number) => void;
}) {
  const job = useJob(game.id);
  const percent = job ? jobPercent(job) : null;
  const handlePress = useCallback(() => onOpen(game), [onOpen, game]);
  const handleFocus = useCallback(() => onFocus(index), [onFocus, index]);
  const badge = useMemo(
    () =>
      marked !== null ? (
        marked ? (
          <span data-tone="signal" data-badge="marked">
            <Check aria-hidden="true" />
          </span>
        ) : undefined
      ) : update || installed || game.bookmarked ? (
        <>
          {update ? (
            <span data-tone="signal" data-badge="update">
              <CircleArrowUp aria-hidden="true" />
            </span>
          ) : installed ? (
            <span data-tone="ok" data-badge="installed">
              <HardDrive aria-hidden="true" />
            </span>
          ) : null}
          {game.bookmarked && (
            <span data-badge="favourite">
              <Star aria-hidden="true" />
            </span>
          )}
        </>
      ) : undefined,
    [marked, update, installed, game.bookmarked],
  );
  return (
    <GameTile
      game={game}
      shape="poster"
      className={cn("cx-grid-tile", marked && "cx-grid-tile-marked", end && "cx-grid-tile-end")}
      autoFocus={anchor}
      progress={job ? (percent === null ? null : percent / 100) : null}
      badge={badge}
      caption={caption ? caption(game, installed) : null}
      onFocused={handleFocus}
      onPress={handlePress}
    />
  );
});

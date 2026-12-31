/* --------------------------------------------------------------------------
   Grid maths for the windowed poster grid, pure.

   The grid is a track as tall as every row; only the rows near the screen and
   near the ring are in the DOM. Everything here works in row/column indexes
   and pixels handed in by the component, so the rules (which rows exist, where
   a page jump lands, when to ask for more games) are tested without layout.
   -------------------------------------------------------------------------- */

export interface GridMetrics {
  columns: number;
  /** Width of one tile, px. */
  tile: number;
  /** Distance between the tops of two rows, px. */
  pitch: number;
}

export interface GridMeasureInput {
  /** Inner width of the grid, px. `0` when there is no layout (unit tests). */
  width: number;
  /** One console unit, px. */
  unit: number;
  /** Smallest tile the grid accepts, in console units. */
  minTile: number;
  /** Gap between two tiles, in console units. */
  gap: number;
  /** Room under the art for the focused title and the row gap, in console units. */
  copy: number;
  /** Art height over width (a 2:3 poster is 1.5). */
  ratio?: number;
}

export const GRID_FALLBACK_COLUMNS = 7;
export const GRID_MAX_COLUMNS = 12;

/**
 * As many columns as fit at the minimum tile width; the tiles then stretch to
 * fill the row. A larger UI scale makes the unit bigger, so the same screen
 * holds fewer, bigger posters.
 */
export function measureGrid({ width, unit, minTile, gap, copy, ratio = 1.5 }: GridMeasureInput): GridMetrics {
  if (!(width > 0) || !(unit > 0)) {
    const tile = minTile;
    return { columns: GRID_FALLBACK_COLUMNS, tile, pitch: tile * ratio + copy };
  }
  const gapPx = gap * unit;
  const fit = Math.floor((width + gapPx) / (minTile * unit + gapPx));
  const columns = Math.min(GRID_MAX_COLUMNS, Math.max(1, fit));
  const tile = (width - gapPx * (columns - 1)) / columns;
  return { columns, tile, pitch: tile * ratio + copy * unit };
}

export function rowCount(count: number, columns: number): number {
  return columns > 0 ? Math.ceil(Math.max(0, count) / columns) : 0;
}

export function rowOf(index: number, columns: number): number {
  return columns > 0 ? Math.floor(Math.max(0, index) / columns) : 0;
}

/** Whole rows a screen holds; a jump of this many rows is "one page". */
export function rowsPerPage(viewport: number, pitch: number): number {
  if (!(viewport > 0) || !(pitch > 0)) return 2;
  return Math.max(1, Math.round(viewport / pitch));
}

export interface GridWindowInput {
  /** Rows in the whole grid. */
  rows: number;
  /** Row holding the ring. */
  focusRow: number;
  /** First row on screen (from the track position). */
  scrollRow: number;
  /** Rows a screen holds. */
  pageRows: number;
  /** Extra rows kept above and below the screen. */
  overscan?: number;
}

/**
 * The rows to render, ascending. Two ranges, usually one: the screen plus an
 * overscan (so a scroll never shows a hole), and the ring's row with its two
 * neighbours (so Up and Down always find a tile, even when a pointer wheel
 * moved the screen far away from the ring).
 */
export function windowRows({ rows, focusRow, scrollRow, pageRows, overscan = 2 }: GridWindowInput): number[] {
  if (rows <= 0) return [];
  const last = rows - 1;
  const clamp = (value: number) => Math.min(last, Math.max(0, value));
  const picked = new Set<number>();
  const screenFirst = clamp(scrollRow - overscan);
  const screenLast = clamp(scrollRow + pageRows + overscan);
  for (let row = screenFirst; row <= screenLast; row += 1) picked.add(row);
  for (let row = clamp(focusRow - 1); row <= clamp(focusRow + 1); row += 1) picked.add(row);
  return [...picked].sort((a, b) => a - b);
}

/**
 * Where LT/RT puts the ring: one page up or down in the same column. Past the
 * end it lands on the last row (the last tile when that row is short); at the
 * edge it stays where it is.
 */
export function pageTarget(input: { index: number; count: number; columns: number; pageRows: number; direction: -1 | 1 }): number {
  const { index, count, columns, pageRows, direction } = input;
  if (count <= 0 || columns <= 0) return 0;
  const current = Math.min(count - 1, Math.max(0, index));
  const column = current % columns;
  const lastRow = rowOf(count - 1, columns);
  const row = Math.min(lastRow, Math.max(0, rowOf(current, columns) + direction * Math.max(1, pageRows)));
  return Math.min(count - 1, row * columns + column);
}

/** Ask for the next page of games once the rendered rows come this close to the end. */
export function nearEnd(input: { lastRenderedRow: number; rows: number; threshold?: number }): boolean {
  const { lastRenderedRow, rows, threshold = 4 } = input;
  if (rows <= 0) return true;
  return lastRenderedRow >= rows - 1 - threshold;
}

/** Keep an index valid after the list changed length. */
export function clampIndex(index: number, count: number): number {
  if (count <= 0) return 0;
  return Math.min(count - 1, Math.max(0, Math.trunc(index) || 0));
}

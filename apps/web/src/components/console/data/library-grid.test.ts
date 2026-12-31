import { describe, expect, it } from "vitest";
import {
  GRID_FALLBACK_COLUMNS,
  GRID_MAX_COLUMNS,
  clampIndex,
  measureGrid,
  nearEnd,
  pageTarget,
  rowCount,
  rowOf,
  rowsPerPage,
  windowRows,
} from "./library-grid";

const base = { minTile: 210, gap: 24, copy: 124 };

describe("measureGrid", () => {
  it("fits seven posters across a 1080p safe area", () => {
    const grid = measureGrid({ ...base, width: 1728, unit: 1 });
    expect(grid.columns).toBe(7);
    // Seven tiles and six gaps fill the row exactly.
    expect(grid.tile * 7 + 24 * 6).toBeCloseTo(1728, 6);
    expect(grid.pitch).toBeCloseTo(grid.tile * 1.5 + 124, 6);
  });

  it("is the same grid at 720p, in smaller pixels", () => {
    const unit = 1280 / 1920;
    const grid = measureGrid({ ...base, width: 1728 * unit, unit });
    expect(grid.columns).toBe(7);
    expect(grid.pitch).toBeCloseTo(measureGrid({ ...base, width: 1728, unit: 1 }).pitch * unit, 6);
  });

  it("drops columns when the player scales the UI up", () => {
    expect(measureGrid({ ...base, width: 1728, unit: 1.25 }).columns).toBe(6);
    expect(measureGrid({ ...base, width: 1728, unit: 0.85 }).columns).toBe(8);
  });

  it("never returns less than one column or more than the cap", () => {
    expect(measureGrid({ ...base, width: 120, unit: 1 }).columns).toBe(1);
    expect(measureGrid({ ...base, width: 100_000, unit: 1 }).columns).toBe(GRID_MAX_COLUMNS);
  });

  it("falls back to a sane grid without layout", () => {
    const grid = measureGrid({ ...base, width: 0, unit: 0 });
    expect(grid.columns).toBe(GRID_FALLBACK_COLUMNS);
    expect(grid.pitch).toBeGreaterThan(0);
  });
});

describe("rows", () => {
  it("counts rows and finds the row of an index", () => {
    expect(rowCount(0, 7)).toBe(0);
    expect(rowCount(7, 7)).toBe(1);
    expect(rowCount(8, 7)).toBe(2);
    expect(rowOf(0, 7)).toBe(0);
    expect(rowOf(6, 7)).toBe(0);
    expect(rowOf(7, 7)).toBe(1);
    expect(rowOf(-3, 7)).toBe(0);
  });

  it("rounds the screen to whole rows, at least one", () => {
    expect(rowsPerPage(836, 463)).toBe(2);
    expect(rowsPerPage(836, 300)).toBe(3);
    expect(rowsPerPage(200, 463)).toBe(1);
    expect(rowsPerPage(0, 0)).toBe(2);
  });
});

describe("windowRows", () => {
  it("renders the screen plus an overscan", () => {
    expect(windowRows({ rows: 500, focusRow: 100, scrollRow: 100, pageRows: 2 })).toEqual([98, 99, 100, 101, 102, 103, 104]);
  });

  it("clamps at both ends", () => {
    expect(windowRows({ rows: 500, focusRow: 0, scrollRow: 0, pageRows: 2 })).toEqual([0, 1, 2, 3, 4]);
    expect(windowRows({ rows: 500, focusRow: 499, scrollRow: 499, pageRows: 2 })).toEqual([497, 498, 499]);
    expect(windowRows({ rows: 2, focusRow: 0, scrollRow: 0, pageRows: 2 })).toEqual([0, 1]);
    expect(windowRows({ rows: 0, focusRow: 0, scrollRow: 0, pageRows: 2 })).toEqual([]);
  });

  it("stays small whatever the size of the library", () => {
    for (const rows of [10, 1_000, 100_000]) {
      const rendered = windowRows({ rows, focusRow: Math.floor(rows / 2), scrollRow: Math.floor(rows / 2), pageRows: 2 });
      expect(rendered.length).toBeLessThanOrEqual(7);
    }
  });

  it("always holds the ring's row and its two neighbours", () => {
    // The pointer wheel moved the screen far away from the ring.
    const rendered = windowRows({ rows: 500, focusRow: 10, scrollRow: 300, pageRows: 2 });
    expect(rendered).toEqual([9, 10, 11, 298, 299, 300, 301, 302, 303, 304]);
    for (let focusRow = 0; focusRow < 60; focusRow += 1) {
      for (const scrollRow of [0, focusRow, Math.max(0, focusRow - 1), 59]) {
        const rows = windowRows({ rows: 60, focusRow, scrollRow, pageRows: 2 });
        expect(rows).toContain(focusRow);
        if (focusRow > 0) expect(rows).toContain(focusRow - 1);
        if (focusRow < 59) expect(rows).toContain(focusRow + 1);
        expect([...rows].sort((a, b) => a - b)).toEqual(rows);
        expect(new Set(rows).size).toBe(rows.length);
      }
    }
  });

  it("keeps the rows a page jump leaves behind while the track slides", () => {
    // Ring jumped two rows down; the track has not reported its new place yet.
    const rendered = windowRows({ rows: 500, focusRow: 12, scrollRow: 10, pageRows: 2 });
    expect(rendered).toEqual([8, 9, 10, 11, 12, 13, 14]);
  });
});

describe("pageTarget", () => {
  const grid = { count: 100, columns: 7, pageRows: 2 };

  it("moves one page and keeps the column", () => {
    expect(pageTarget({ ...grid, index: 3, direction: 1 })).toBe(17);
    expect(pageTarget({ ...grid, index: 17, direction: -1 })).toBe(3);
  });

  it("stops at the first row", () => {
    expect(pageTarget({ ...grid, index: 10, direction: -1 })).toBe(3);
    expect(pageTarget({ ...grid, index: 3, direction: -1 })).toBe(3);
  });

  it("lands on the last row, on the last tile when that row is short", () => {
    // 100 games in 7 columns: the last row holds indexes 98 and 99.
    expect(pageTarget({ ...grid, index: 85, direction: 1 })).toBe(99);
    expect(pageTarget({ ...grid, index: 84, direction: 1 })).toBe(98);
    expect(pageTarget({ ...grid, index: 99, direction: 1 })).toBe(99);
  });

  it("always answers a real index", () => {
    for (let index = -5; index < 110; index += 1) {
      for (const direction of [-1, 1] as const) {
        const target = pageTarget({ ...grid, index, direction });
        expect(target).toBeGreaterThanOrEqual(0);
        expect(target).toBeLessThan(100);
      }
    }
    expect(pageTarget({ count: 0, columns: 7, pageRows: 2, index: 4, direction: 1 })).toBe(0);
  });
});

describe("nearEnd and clampIndex", () => {
  it("asks for more a few rows before the end", () => {
    expect(nearEnd({ lastRenderedRow: 10, rows: 29 })).toBe(false);
    expect(nearEnd({ lastRenderedRow: 24, rows: 29 })).toBe(true);
    expect(nearEnd({ lastRenderedRow: 4, rows: 5 })).toBe(true);
    expect(nearEnd({ lastRenderedRow: 0, rows: 0 })).toBe(true);
  });

  it("keeps an index inside the list", () => {
    expect(clampIndex(5, 3)).toBe(2);
    expect(clampIndex(-1, 3)).toBe(0);
    expect(clampIndex(2, 0)).toBe(0);
    expect(clampIndex(Number.NaN, 3)).toBe(0);
  });
});

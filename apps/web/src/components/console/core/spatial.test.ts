import { describe, expect, it } from "vitest";
import { crossOverlap, pickInDirection, trackOffset, type Rect } from "./spatial";

const rect = (left: number, top: number, width = 100, height = 100): Rect => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});

describe("spatial navigation", () => {
  const origin = rect(200, 200);

  it("picks the nearest neighbour on each side", () => {
    const candidates = [rect(320, 200), rect(80, 200), rect(200, 320), rect(200, 80), rect(440, 200)];
    expect(pickInDirection(origin, candidates, "right")).toBe(0);
    expect(pickInDirection(origin, candidates, "left")).toBe(1);
    expect(pickInDirection(origin, candidates, "down")).toBe(2);
    expect(pickInDirection(origin, candidates, "up")).toBe(3);
  });

  it("returns -1 against an edge instead of wrapping", () => {
    expect(pickInDirection(origin, [rect(80, 200)], "right")).toBe(-1);
    expect(pickInDirection(origin, [], "down")).toBe(-1);
  });

  it("prefers the same row over a closer diagonal", () => {
    const sameRowFar = rect(900, 210);
    const diagonalNear = rect(310, 330);
    expect(pickInDirection(origin, [diagonalNear, sameRowFar], "right")).toBe(1);
  });

  it("falls back to a diagonal when the row is empty", () => {
    const diagonal = rect(400, 420);
    expect(pickInDirection(origin, [diagonal], "down")).toBe(0);
  });

  it("ignores a rectangle that only overlaps the origin", () => {
    expect(pickInDirection(origin, [rect(210, 210, 60, 60)], "right")).toBe(-1);
  });

  it("moves between rows of different widths", () => {
    const wide = rect(0, 400, 1200, 80);
    expect(pickInDirection(origin, [wide], "down")).toBe(0);
    expect(pickInDirection(wide, [origin, rect(600, 200)], "up")).toBeGreaterThanOrEqual(0);
  });

  it("measures cross-axis overlap", () => {
    expect(crossOverlap(origin, rect(400, 250), "right")).toBe(50);
    expect(crossOverlap(origin, rect(400, 400), "right")).toBeLessThan(0);
  });
});

describe("track offset", () => {
  const base = { viewport: 1000, content: 3000, itemSize: 200, current: 0 };

  it("does not move for an item already on screen", () => {
    expect(trackOffset({ ...base, itemStart: 300, align: "nearest" })).toBe(0);
  });

  it("moves the least to reveal an item past either edge", () => {
    expect(trackOffset({ ...base, itemStart: 950, align: "nearest", padEnd: 50 })).toBe(200);
    expect(trackOffset({ ...base, current: 800, itemStart: 600, align: "nearest", padStart: 40 })).toBe(560);
  });

  it("pins a rail item at the leading padding", () => {
    expect(trackOffset({ ...base, itemStart: 640, align: "start", padStart: 96 })).toBe(544);
  });

  it("centres an item", () => {
    expect(trackOffset({ ...base, itemStart: 1400, align: "center" })).toBe(1000);
  });

  it("clamps to the content", () => {
    expect(trackOffset({ ...base, itemStart: 2900, align: "start" })).toBe(2000);
    expect(trackOffset({ ...base, itemStart: 10, align: "center" })).toBe(0);
    expect(trackOffset({ ...base, content: 600, itemStart: 500, align: "start" })).toBe(0);
  });
});

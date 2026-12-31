// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { moveFocus, resetFocusProbe } from "./focus";

/**
 * jsdom has no layout, so every element here is given its rectangle by hand.
 * The screen under test is the one that used to go wrong: a fixed bar above a
 * scroller whose first row has slid up, under the bar.
 */
type Box = [left: number, top: number, width: number, height: number];

function place(element: HTMLElement, [left, top, width, height]: Box): void {
  const rect = { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) };
  element.getBoundingClientRect = () => rect as DOMRect;
  element.getClientRects = () => [rect] as unknown as DOMRectList;
}

function focusable(parent: HTMLElement, name: string, box: Box): HTMLElement {
  const element = document.createElement("button");
  element.setAttribute("data-cx-focus", "");
  element.textContent = name;
  place(element, box);
  parent.append(element);
  return element;
}

let root: HTMLElement;
let bar: HTMLElement;
let rows: HTMLElement[];

beforeEach(() => {
  resetFocusProbe();
  place(document.documentElement, [0, 0, 1280, 720]);
  root = document.createElement("div");
  place(root, [0, 0, 1280, 720]);
  document.body.append(root);

  bar = focusable(root, "bar", [100, 40, 120, 40]);

  // Viewport from y=100; the track has scrolled so row 1 is clipped above it.
  const viewport = document.createElement("div");
  place(viewport, [0, 100, 1280, 520]);
  const track = document.createElement("div");
  track.setAttribute("data-cx-track", "y");
  place(track, [0, -200, 1280, 1200]);
  viewport.append(track);
  root.append(viewport);
  rows = [
    focusable(track, "row 1", [100, -190, 180, 220]),
    focusable(track, "row 2", [100, 110, 180, 220]),
    focusable(track, "row 3", [100, 410, 180, 220]),
    focusable(track, "row 4", [100, 710, 180, 220]),
  ];
});
afterEach(() => {
  root.remove();
  resetFocusProbe();
});

const focused = () => document.activeElement?.textContent;

describe("moveFocus across a scroller", () => {
  it("walks the scroller row by row before it leaves for the bar", () => {
    rows[1]!.focus();
    // The bar is nearer on screen than the clipped row; the row still wins.
    moveFocus(root, "up");
    expect(focused()).toBe("row 1");
    // The scroller has brought row 1 on screen; nothing is above it but the bar.
    place(rows[0]!, [100, 110, 180, 220]);
    place(rows[1]!, [100, 410, 180, 220]);
    moveFocus(root, "up");
    expect(focused()).toBe("bar");
  });

  it("reaches rows that are below the screen", () => {
    rows[2]!.focus();
    moveFocus(root, "down");
    expect(focused()).toBe("row 4");
    expect(moveFocus(root, "down")).toBeNull();
    expect(focused()).toBe("row 4");
  });

  it("does not treat a row hidden under the bar as being above the bar", () => {
    bar.focus();
    expect(moveFocus(root, "up")).toBeNull();
    expect(focused()).toBe("bar");
  });

  it("enters the scroller on the row that is on screen", () => {
    bar.focus();
    moveFocus(root, "down");
    expect(focused()).toBe("row 2");
  });
});

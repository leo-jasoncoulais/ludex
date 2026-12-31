import { describe, expect, it } from "vitest";
import { markFocus, resolveFocus, sameMark, sectionOf, type FocusEntry } from "./downloads-focus";

const entry = (key: string, jobId: string | null = null): FocusEntry => ({ key, jobId });

const list = (): FocusEntry[] => [
  entry("hero:toggle", "a"),
  entry("hero:cancel", "a"),
  entry("queue:b", "b"),
  entry("queue:c", "c"),
  entry("history:x", "x"),
  entry("history:y", "y"),
  entry("tools:clear"),
];

describe("markFocus", () => {
  it("records where a control sits in its section and in the list", () => {
    expect(markFocus(list(), "queue:c")).toEqual({ key: "queue:c", jobId: "c", section: "queue", sectionIndex: 1, index: 3 });
    expect(markFocus(list(), "nope")).toBeNull();
    expect(sectionOf("history:job:1")).toBe("history");
  });
});

describe("resolveFocus", () => {
  it("starts on the first control", () => {
    expect(resolveFocus(list(), null)).toBe("hero:toggle");
    expect(resolveFocus([], null)).toBeNull();
  });

  it("does not move while the control is still there", () => {
    const mark = markFocus(list(), "history:x");
    expect(resolveFocus(list(), mark)).toBe("history:x");
  });

  it("hands a removed row's ring to the row that took its place", () => {
    const mark = markFocus(list(), "queue:b");
    const next = list().filter((item) => item.key !== "queue:b");
    expect(resolveFocus(next, mark)).toBe("queue:c");
  });

  it("falls back to the last row of the section when the last one goes", () => {
    const mark = markFocus(list(), "history:y");
    const next = list().filter((item) => item.key !== "history:y");
    expect(resolveFocus(next, mark)).toBe("history:x");
  });

  it("moves up when the whole section is gone", () => {
    const mark = markFocus(list(), "tools:clear");
    const next = list().filter((item) => !item.key.startsWith("history:") && item.key !== "tools:clear");
    expect(resolveFocus(next, mark)).toBe("queue:c");
  });

  it("follows a job from the queue into the hero when it starts", () => {
    const mark = markFocus(list(), "queue:b");
    // `a` finished: `b` is now the lead and left the queue.
    const next = [entry("hero:toggle", "b"), entry("hero:cancel", "b"), entry("queue:c", "c"), entry("history:a", "a")];
    expect(resolveFocus(next, mark)).toBe("hero:toggle");
  });

  it("follows a paused lead back into the queue", () => {
    const mark = markFocus(list(), "hero:toggle");
    // `a` was paused: `b` runs in the hero, `a` waits in the queue.
    const next = [entry("hero:toggle", "b"), entry("hero:cancel", "b"), entry("queue:a", "a"), entry("queue:c", "c")];
    expect(resolveFocus(next, mark)).toBe("queue:a");
  });

  it("starts over on the first hero button when its job is gone", () => {
    const mark = markFocus(list(), "hero:cancel");
    const next = [entry("hero:toggle", "b"), entry("hero:cancel", "b"), entry("queue:c", "c"), entry("history:a", "a")];
    expect(resolveFocus(next, mark)).toBe("hero:toggle");
  });

  it("does not chase a job into the history", () => {
    const mark = markFocus(list(), "queue:b");
    // `b` was cancelled and is now a history row.
    const next = [entry("hero:toggle", "a"), entry("queue:c", "c"), entry("history:b", "b"), entry("history:x", "x")];
    expect(resolveFocus(next, mark)).toBe("queue:c");
  });

  it("lands on what is left when the hero goes and nothing waits", () => {
    const mark = markFocus([entry("hero:toggle", "a"), entry("hero:cancel", "a"), entry("history:x", "x")], "hero:cancel");
    expect(resolveFocus([entry("idle:library"), entry("history:a", "a"), entry("history:x", "x")], mark)).toBe("idle:library");
  });
});

describe("sameMark", () => {
  it("compares position as well as identity", () => {
    const mark = markFocus(list(), "queue:c");
    expect(sameMark(mark, markFocus(list(), "queue:c"))).toBe(true);
    expect(sameMark(mark, markFocus(list().slice(1), "queue:c"))).toBe(false);
    expect(sameMark(null, null)).toBe(true);
    expect(sameMark(mark, null)).toBe(false);
  });
});

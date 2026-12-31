import { describe, expect, it } from "vitest";
import {
  RECENT_SEARCHES_LIMIT,
  SEARCH_KEY_COLUMNS,
  SEARCH_QUERY_MAX,
  applySearchEdit,
  forgetSearch,
  normalizeQuery,
  parseRecentSearches,
  rememberSearch,
  searchKeyRows,
} from "./library-search";

describe("search keys", () => {
  it("lays out A–Z then the digits on six columns, each once", () => {
    const rows = searchKeyRows();
    expect(rows).toHaveLength(6);
    for (const row of rows) expect(row).toHaveLength(SEARCH_KEY_COLUMNS);
    const flat = rows.flat();
    expect(flat.slice(0, 26).join("")).toBe("abcdefghijklmnopqrstuvwxyz");
    expect(flat.slice(26).join("")).toBe("1234567890");
    expect(new Set(flat).size).toBe(36);
  });
});

describe("applySearchEdit", () => {
  it("types, deletes and clears", () => {
    let query = "";
    for (const char of "doom") query = applySearchEdit(query, { kind: "char", char });
    expect(query).toBe("doom");
    expect(applySearchEdit(query, { kind: "backspace" })).toBe("doo");
    expect(applySearchEdit(query, { kind: "clear" })).toBe("");
    expect(applySearchEdit("", { kind: "backspace" })).toBe("");
  });

  it("never starts with a space and never doubles one", () => {
    expect(applySearchEdit("", { kind: "space" })).toBe("");
    expect(applySearchEdit("half", { kind: "space" })).toBe("half ");
    expect(applySearchEdit("half ", { kind: "space" })).toBe("half ");
    expect(applySearchEdit("half", { kind: "char", char: " " })).toBe("half");
  });

  it("deletes a whole character, not half a surrogate pair", () => {
    expect(applySearchEdit("ab😀", { kind: "backspace" })).toBe("ab");
    expect(applySearchEdit("é", { kind: "backspace" })).toBe("");
  });

  it("stops at the maximum length", () => {
    const full = "a".repeat(SEARCH_QUERY_MAX);
    expect(applySearchEdit(full, { kind: "char", char: "b" })).toBe(full);
    expect(applySearchEdit(full, { kind: "space" })).toBe(full);
  });

  it("ignores anything that is not one character", () => {
    expect(applySearchEdit("a", { kind: "char", char: "Enter" })).toBe("a");
    expect(applySearchEdit("a", { kind: "char", char: "" })).toBe("a");
  });

  it("trims and single-spaces what goes to the server", () => {
    expect(normalizeQuery("  half   life ")).toBe("half life");
    expect(normalizeQuery("   ")).toBe("");
  });
});

describe("recent searches", () => {
  it("keeps the newest first and one entry per query", () => {
    let list: string[] = [];
    list = rememberSearch(list, "doom");
    list = rememberSearch(list, "Half Life");
    list = rememberSearch(list, " DOOM ");
    expect(list).toEqual(["DOOM", "Half Life"]);
  });

  it("does not keep a one-letter search", () => {
    expect(rememberSearch(["doom"], "d")).toEqual(["doom"]);
    expect(rememberSearch(["doom"], "  ")).toEqual(["doom"]);
  });

  it("caps the list", () => {
    let list: string[] = [];
    for (let index = 0; index < RECENT_SEARCHES_LIMIT + 4; index += 1) list = rememberSearch(list, `query ${index}`);
    expect(list).toHaveLength(RECENT_SEARCHES_LIMIT);
    expect(list[0]).toBe(`query ${RECENT_SEARCHES_LIMIT + 3}`);
  });

  it("forgets one query whatever its case", () => {
    expect(forgetSearch(["Doom", "Quake"], "doom")).toEqual(["Quake"]);
  });

  it("reads storage defensively", () => {
    expect(parseRecentSearches(null)).toEqual([]);
    expect(parseRecentSearches("nope")).toEqual([]);
    expect(parseRecentSearches('{"a":1}')).toEqual([]);
    expect(parseRecentSearches(JSON.stringify(["doom", 4, "", " Doom ", "quake", null]))).toEqual(["doom", "quake"]);
    const many = Array.from({ length: 30 }, (_, index) => `q${index}x`);
    expect(parseRecentSearches(JSON.stringify(many))).toHaveLength(RECENT_SEARCHES_LIMIT);
  });
});

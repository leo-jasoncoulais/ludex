/* --------------------------------------------------------------------------
   Couch search, pure.

   The search screen carries its own compact key grid: letters in alphabetical
   order (nobody touch-types with a d-pad, and A–Z is faster to scan from a
   sofa than QWERTY), digits under them. The full keyboard stays one key away
   for accents and symbols. This module knows the layout, how a key edits the
   query, and the short list of searches worth offering again.
   -------------------------------------------------------------------------- */

export const SEARCH_KEY_COLUMNS = 6;
export const SEARCH_QUERY_MAX = 48;
export const SEARCH_DEBOUNCE_MS = 200;
/** Results one query asks the server for. */
export const SEARCH_RESULT_LIMIT = 60;

const KEYS = "abcdefghijklmnopqrstuvwxyz1234567890";

/** Six columns of characters: A–Z, then the digits. */
export function searchKeyRows(): string[][] {
  const chars = Array.from(KEYS);
  const rows: string[][] = [];
  for (let start = 0; start < chars.length; start += SEARCH_KEY_COLUMNS) {
    rows.push(chars.slice(start, start + SEARCH_KEY_COLUMNS));
  }
  return rows;
}

export type SearchEdit = { kind: "char"; char: string } | { kind: "space" } | { kind: "backspace" } | { kind: "clear" };

/** Apply one key. A query never starts with a space, never doubles one, never outgrows the field. */
export function applySearchEdit(query: string, edit: SearchEdit): string {
  switch (edit.kind) {
    case "clear":
      return "";
    case "backspace":
      return Array.from(query).slice(0, -1).join("");
    case "space":
      if (query.length === 0 || query.endsWith(" ")) return query;
      return Array.from(query).length >= SEARCH_QUERY_MAX ? query : `${query} `;
    case "char": {
      if (Array.from(edit.char).length !== 1 || edit.char === " ") return query;
      return Array.from(query).length >= SEARCH_QUERY_MAX ? query : query + edit.char;
    }
  }
}

/** What is sent to the server: trimmed, single-spaced. Empty means "no search". */
export function normalizeQuery(query: string): string {
  return query.trim().replace(/\s+/g, " ");
}

/* ----------------------------- recent searches ---------------------------- */

export const RECENT_SEARCHES_STORAGE_KEY = "ludex.console.recentSearches";
export const RECENT_SEARCHES_LIMIT = 6;

export function parseRecentSearches(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    const list: string[] = [];
    for (const item of value) {
      if (typeof item !== "string") continue;
      const query = normalizeQuery(item).slice(0, SEARCH_QUERY_MAX);
      const key = query.toLowerCase();
      if (!query || seen.has(key)) continue;
      seen.add(key);
      list.push(query);
      if (list.length >= RECENT_SEARCHES_LIMIT) break;
    }
    return list;
  } catch {
    return [];
  }
}

/** Newest first, one entry per query whatever its case; a too-short query is not worth keeping. */
export function rememberSearch(list: readonly string[], query: string): string[] {
  const next = normalizeQuery(query);
  if (next.length < 2) return [...list];
  const key = next.toLowerCase();
  return [next, ...list.filter((item) => item.toLowerCase() !== key)].slice(0, RECENT_SEARCHES_LIMIT);
}

export function forgetSearch(list: readonly string[], query: string): string[] {
  const key = normalizeQuery(query).toLowerCase();
  return list.filter((item) => item.toLowerCase() !== key);
}

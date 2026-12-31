/**
 * On-screen keyboard model, pure.
 *
 * Three pages (letters, capitals, symbols) on one 10-column grid, so the ring
 * keeps its column when the page changes. The action row lives in the view;
 * this module only knows characters and how a key edits the value.
 */

export type OskPage = "lower" | "upper" | "symbols";

const LOWER: readonly string[] = ["1234567890", "qwertyuiop", "asdfghjkl@", "zxcvbnm.-_"];
const UPPER: readonly string[] = ["1234567890", "QWERTYUIOP", "ASDFGHJKL@", "ZXCVBNM.-_"];
const SYMBOLS: readonly string[] = ["!?#$%&*+=/", "()[]{}<>:;", "'\",~^|\\`€£", "éèàùçâêîôû"];

export const OSK_COLUMNS = 10;

export function oskRows(page: OskPage): readonly (readonly string[])[] {
  const rows = page === "lower" ? LOWER : page === "upper" ? UPPER : SYMBOLS;
  return rows.map((row) => Array.from(row));
}

export const OSK_DEFAULT_MAX = 128;

export type OskEdit = { kind: "char"; char: string } | { kind: "backspace" } | { kind: "clear" } | { kind: "space" };

/** Apply one edit. The value never exceeds `maxLength`; a number field keeps digits only. */
export function applyOskEdit(
  value: string,
  edit: OskEdit,
  options: { maxLength?: number; kind?: "text" | "password" | "number" | "url" } = {},
): string {
  const max = options.maxLength ?? OSK_DEFAULT_MAX;
  switch (edit.kind) {
    case "backspace":
      return Array.from(value).slice(0, -1).join("");
    case "clear":
      return "";
    case "space":
      if (options.kind === "number" || options.kind === "url" || options.kind === "password") return value;
      return value.length === 0 || value.endsWith(" ") || value.length >= max ? value : `${value} `;
    case "char": {
      if (Array.from(edit.char).length !== 1) return value;
      if (options.kind === "number" && !/[0-9.,-]/.test(edit.char)) return value;
      if (Array.from(value).length >= max) return value;
      return value + edit.char;
    }
  }
}

/** Shift is one-shot: a capital, then back to lowercase. */
export function pageAfterChar(page: OskPage, sticky: boolean): OskPage {
  return page === "upper" && !sticky ? "lower" : page;
}

/** What the field shows for a password: one bullet per character. */
export function maskValue(value: string, reveal: boolean): string {
  return reveal ? value : "•".repeat(Array.from(value).length);
}

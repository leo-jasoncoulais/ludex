import { describe, expect, it } from "vitest";
import { OSK_COLUMNS, applyOskEdit, maskValue, oskRows, pageAfterChar } from "./osk";

describe("on-screen keyboard model", () => {
  it("keeps every page on the same 10-column grid", () => {
    for (const page of ["lower", "upper", "symbols"] as const) {
      const rows = oskRows(page);
      expect(rows).toHaveLength(4);
      for (const row of rows) expect(row).toHaveLength(OSK_COLUMNS);
    }
  });

  it("appends, deletes and clears", () => {
    let value = "";
    value = applyOskEdit(value, { kind: "char", char: "a" });
    value = applyOskEdit(value, { kind: "char", char: "é" });
    expect(value).toBe("aé");
    value = applyOskEdit(value, { kind: "space" });
    value = applyOskEdit(value, { kind: "space" });
    expect(value).toBe("aé ");
    value = applyOskEdit(value, { kind: "backspace" });
    expect(value).toBe("aé");
    expect(applyOskEdit(value, { kind: "clear" })).toBe("");
  });

  it("never starts with a space and never exceeds the limit", () => {
    expect(applyOskEdit("", { kind: "space" })).toBe("");
    expect(applyOskEdit("abc", { kind: "char", char: "d" }, { maxLength: 3 })).toBe("abc");
  });

  it("keeps a number field numeric and a password free of spaces", () => {
    expect(applyOskEdit("12", { kind: "char", char: "x" }, { kind: "number" })).toBe("12");
    expect(applyOskEdit("12", { kind: "char", char: "3" }, { kind: "number" })).toBe("123");
    expect(applyOskEdit("secret", { kind: "space" }, { kind: "password" })).toBe("secret");
  });

  it("drops shift after one capital unless it is locked", () => {
    expect(pageAfterChar("upper", false)).toBe("lower");
    expect(pageAfterChar("upper", true)).toBe("upper");
    expect(pageAfterChar("symbols", false)).toBe("symbols");
  });

  it("masks a password one bullet per character", () => {
    expect(maskValue("abc", false)).toBe("•••");
    expect(maskValue("abc", true)).toBe("abc");
  });
});

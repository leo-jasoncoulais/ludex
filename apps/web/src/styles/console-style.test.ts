import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

/* --------------------------------------------------------------------------
   Console stylesheet contract.

   The Console has to hold 60 fps on WebKitGTK (Wayland + NVIDIA) and WebView2
   and stay readable at three metres. Both are properties of the stylesheet as
   much as of the code, so they are pinned here:

   - everything is sized in `--u`, one pixel of a 1920×1080 frame;
   - no words below 20u, body copy at 28u;
   - only `transform` and `opacity` transition or animate;
   - no blur, no backdrop-filter;
   - the pad loop ignores scopes while an `aria-modal` dialog exists, so no
     Console surface may ever claim it.
   -------------------------------------------------------------------------- */

const srcRoot = new URL("..", import.meta.url).pathname;
const stylesDir = path.join(srcRoot, "styles");
const SHEETS = fs
  .readdirSync(stylesDir)
  .filter((file) => /^console(?:-[a-z]+)?\.css$/.test(file))
  .map((file) => ({ file, css: fs.readFileSync(path.join(stylesDir, file), "utf8") }));
const base = SHEETS.find((sheet) => sheet.file === "console.css")?.css ?? "";

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return walk(full);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
  });
}
const SOURCES = walk(path.join(srcRoot, "components", "console"));

/** `--cx-<name>: calc(var(--u) * N)` → N, in 1080p pixels. */
function step(name: string): number {
  const match = new RegExp(`--cx-${name}:\\s*calc\\(var\\(--u\\) \\* (\\d+(?:\\.\\d+)?)\\)`).exec(base);
  expect(match, `--cx-${name} must be expressed in --u`).not.toBeNull();
  return Number(match?.[1]);
}

/** Declarations of `property` in a sheet, with comments stripped. */
function declarations(css: string, property: string): string[] {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...clean.matchAll(new RegExp(`(?:^|[;{\\s])${property}\\s*:\\s*([^;}]+)`, "g"))].map((match) => match[1]!.trim());
}

describe("console stylesheet", () => {
  it("ships the base sheet and one sheet per screen family", () => {
    expect(SHEETS.map((sheet) => sheet.file).sort()).toEqual([
      "console-activity.css",
      "console-game.css",
      "console-library.css",
      "console-settings.css",
      "console.css",
    ]);
  });

  it("derives the unit from a 1920×1080 frame, the UI scale and nothing else", () => {
    expect(base).toContain("--u: calc(min(100vw / 1920, 100vh / 1080) * var(--cx-scale));");
    expect(base).toContain("--cx-band-x: calc(100vw * var(--cx-safe) / 100);");
    expect(base).toContain("--cx-band-y: calc(100vh * var(--cx-safe) / 100);");
    // Content starts inside the band, with room for a focused tile to grow.
    expect(base).toContain("--safe-x: calc(var(--cx-band-x) + var(--u) * 20);");
    expect(base).toContain("--safe-y: var(--cx-band-y);");
  });

  it("keeps the ten-foot type scale ordered above its floor", () => {
    const scale = ["meta", "body", "lead", "title", "h1", "hero"].map(step);
    expect(scale[0]).toBe(24);
    expect(scale[1]).toBe(28);
    expect([...scale].sort((a, b) => a - b)).toEqual(scale);
    expect(new Set(scale).size).toBe(scale.length);
  });

  it("never sets words below 20u or in a unit that ignores the screen", () => {
    const offenders: string[] = [];
    for (const { file, css } of SHEETS) {
      for (const value of declarations(css, "font-size")) {
        if (/^var\(--cx-(?:meta|body|lead|title|h1|hero)\)$/.test(value)) continue;
        const scaled = /^calc\(var\(--u\) \* (\d+(?:\.\d+)?)\)$/.exec(value);
        if (scaled) {
          if (Number(scaled[1]) < 20) offenders.push(`${file}: font-size ${value}`);
          continue;
        }
        // A size that adapts to the room it has, with a floor in units.
        const fluid = /^clamp\(calc\(var\(--u\) \* (\d+(?:\.\d+)?)\), var\(--cx-[\w-]+\), .+\)$/.exec(value);
        if (fluid && Number(fluid[1]) >= 20) continue;
        offenders.push(`${file}: font-size ${value}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("only ever transitions or animates transform and opacity", () => {
    const offenders: string[] = [];
    for (const { file, css } of SHEETS) {
      for (const value of [...declarations(css, "transition"), ...declarations(css, "transition-property")]) {
        for (const part of value.split(",")) {
          const property = part.trim().split(/\s+/)[0] ?? "";
          if (!["transform", "opacity", "none"].includes(property)) offenders.push(`${file}: transition ${part.trim()}`);
        }
      }
      // Keyframes: every animated declaration is a transform or an opacity.
      const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
      for (const block of clean.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*)[^{}]*\}/g)) {
        for (const declaration of block[2]!.matchAll(/([\w-]+)\s*:\s*[^;{}]+;/g)) {
          if (!["transform", "opacity"].includes(declaration[1]!)) {
            offenders.push(`${file}: @keyframes ${block[1]} animates ${declaration[1]}`);
          }
        }
      }
      for (const value of declarations(css, "will-change")) {
        if (!/^(?:transform|opacity)(?:,\s*(?:transform|opacity))?$/.test(value)) offenders.push(`${file}: will-change ${value}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("never blurs: no backdrop-filter and no filter on any surface", () => {
    for (const { file, css } of SHEETS) {
      const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
      expect(clean, file).not.toMatch(/backdrop-filter\s*:/);
      expect(clean, file).not.toMatch(/(?:^|[;{\s])filter\s*:/);
      expect(clean, file).not.toMatch(/blur\(/);
    }
  });

  it("keeps native scrolling out: scrollers are transform tracks", () => {
    for (const { file, css } of SHEETS) {
      const clean = css.replace(/\/\*[\s\S]*?\*\//g, "");
      expect(clean, file).not.toMatch(/overflow(?:-[xy])?\s*:\s*(?:auto|scroll)/);
      expect(clean, file).not.toMatch(/scroll-behavior\s*:/);
    }
  });

  it("styles the Console with its own classes, not utility classes", () => {
    const offenders: string[] = [];
    for (const file of SOURCES) {
      if (!file.endsWith(".tsx")) continue;
      const source = fs.readFileSync(file, "utf8");
      for (const match of source.matchAll(/className=(?:"([^"]*)"|\{cn\(\s*"([^"]*)")/g)) {
        const classes = (match[1] ?? match[2] ?? "").split(/\s+/).filter(Boolean);
        for (const name of classes) {
          if (!name.startsWith("cx-")) offenders.push(`${path.relative(srcRoot, file)}: ${name}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("never claims aria-modal, which would silence the gamepad", () => {
    const offenders = SOURCES.filter((file) => /aria-modal/.test(fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "")));
    expect(offenders.map((file) => path.relative(srcRoot, file))).toEqual([]);
  });

  it("takes text only through the on-screen keyboard", () => {
    const offenders = SOURCES.filter((file) => /<(?:input|textarea|select)\b/.test(fs.readFileSync(file, "utf8")));
    expect(offenders.map((file) => path.relative(srcRoot, file))).toEqual([]);
  });
});

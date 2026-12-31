import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BUILTIN_THEMES, builtinTheme } from "./registry";
import { contrastRatio, mixHex, roundRatio } from "./contrast";
import { CONSOLE_ROOMS, DEFAULT_CONSOLE_ROOM, cabinetTokens, type ConsoleRoom } from "./console-room";
import { consoleAccent } from "./console-room";
import type { ThemeTokens } from "./types";

/* --------------------------------------------------------------------------
   Console contrast.

   The Console paints words on a wall at three metres, so the target is not
   AA's 4.5:1 but 7:1. Every room is resolved from the app's own tokens (Night
   casts them warm, Projector steps them to black, Daylight renders the app's
   light map) and then runs the TV-safe pass, so every pair below is the
   contract the components inherit. The one composed surface is the wall: the
   hero copy sits over full-bleed artwork under a veil, and this file bounds
   that worst case.

   Values are mirrored from `styles/console.css`; the test fails if they drift.
   -------------------------------------------------------------------------- */

const css = fs.readFileSync(
  path.join(new URL("../styles", import.meta.url).pathname, "console.css"),
  "utf8",
);

/** Mirrors `--cx-wall-opacity` and `--cx-wall-veil` on `.cx-root`. */
const ART_OPACITY = 0.6;
const VEIL = 0.86;

/** The copy column: artwork at wall opacity, under the veil. */
function surfaceOver(wall: string, art: string): string {
  return mixHex(mixHex(wall, art, ART_OPACITY), wall, VEIL);
}

function lightTokens(): ThemeTokens {
  return builtinTheme("bauhaus").tokens;
}

function forRoom(room: ConsoleRoom, themeId: string): ThemeTokens {
  const theme = BUILTIN_THEMES.find((entry) => entry.id === themeId);
  if (!theme) throw new Error(`unknown theme ${themeId}`);
  return cabinetTokens({
    settings: { ...DEFAULT_CONSOLE_ROOM, room },
    tokens: theme.tokens,
    lightTokens: lightTokens(),
    darkTokens: builtinTheme("speranza").tokens,
    mode: theme.mode,
  });
}

describe("console contrast", () => {
  it("keeps the wall veil in sync with the stylesheet", () => {
    expect(css).toContain(`--cx-wall-opacity: ${ART_OPACITY};`);
    expect(css).toContain(`--cx-wall-veil: ${VEIL * 100}%;`);
    expect(css).toContain("opacity: var(--cx-wall-opacity);");
    // The copy column holds the full veil until past the longest hero line.
    expect(css).toMatch(/var\(--bg\) var\(--cx-wall-veil\), transparent\) 48%/);
  });

  it("clears 7:1 for every pair the console paints, in every room and theme", () => {
    const failures: string[] = [];
    const pairs: [keyof ThemeTokens, keyof ThemeTokens][] = [
      ["ink", "bg"],
      ["ink", "bg-deep"],
      ["ink", "surface"],
      ["ink", "surface-2"],
      ["ink-2", "bg-deep"],
      ["ink-2", "surface"],
      ["ink-2", "elevated"],
      ["ink-3", "bg-deep"],
      ["ink-3", "surface"],
      ["ink-3", "surface-2"],
      ["signal-text", "bg-deep"],
      ["signal-text", "surface"],
      ["info", "bg-deep"],
      ["info", "surface"],
      ["danger", "bg-deep"],
      ["ok", "bg-deep"],
    ];
    for (const theme of BUILTIN_THEMES) {
      for (const room of CONSOLE_ROOMS) {
        const tokens = forRoom(room, theme.id);
        for (const [foreground, background] of pairs) {
          const ratio = roundRatio(contrastRatio(tokens[foreground], tokens[background]));
          if (ratio < 7) failures.push(`${theme.id}/${room}: ${foreground}/${background} = ${ratio}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("keeps the hero copy above 7:1 over the worst possible artwork", () => {
    // Pure white and pure black art are the two extremes; the veil is the
    // wall colour, so one of them is the worst case for any polarity.
    const failures: string[] = [];
    for (const theme of BUILTIN_THEMES) {
      for (const room of CONSOLE_ROOMS) {
        const tokens = forRoom(room, theme.id);
        for (const art of ["#ffffff", "#000000"]) {
          const surface = surfaceOver(tokens.bg, art);
          const ratio = roundRatio(contrastRatio(tokens.ink, surface));
          if (ratio < 7) failures.push(`${theme.id}/${room} over ${art}: ink = ${ratio}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("keeps the hero meta line readable over the worst possible artwork", () => {
    // `ink-2` carries the meta line over the wall. It cannot hold 7:1 against
    // pure white art without killing the artwork, so the bound is AA.
    let worst = Number.POSITIVE_INFINITY;
    let where = "";
    for (const theme of BUILTIN_THEMES) {
      for (const room of CONSOLE_ROOMS) {
        const tokens = forRoom(room, theme.id);
        for (const art of ["#ffffff", "#000000"]) {
          const ratio = roundRatio(contrastRatio(tokens["ink-2"], surfaceOver(tokens.bg, art)));
          if (ratio < worst) {
            worst = ratio;
            where = `${theme.id}/${room} over ${art}`;
          }
        }
      }
    }
    expect(worst, `worst meta pair: ${where}`).toBeGreaterThanOrEqual(4.5);
  });

  it("lifts an artwork accent to 7:1 or keeps the theme signal", () => {
    const tokens = forRoom("night", "speranza");
    // A saturated mid-tone is lifted until it clears every Cabinet surface.
    const lifted = consoleAccent("#c2410c", tokens);
    expect(lifted.fellBack).toBe(false);
    expect(lifted.ratio).toBeGreaterThanOrEqual(7);
    expect(lifted.color).not.toBe("#c2410c");
    // A near-grey cannot become a colour without lying about the cover.
    const grey = consoleAccent("#7a7a7a", tokens);
    expect(grey.fellBack).toBe(true);
    expect(grey.color).toBe(tokens.signal);
  });
});

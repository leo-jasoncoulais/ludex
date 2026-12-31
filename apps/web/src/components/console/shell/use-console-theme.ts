import { useLayoutEffect, useMemo, type CSSProperties } from "react";
import type { PadFamily } from "@/lib/controller-identity";
import { useInput } from "@/lib/input/input-provider";
import { useConsoleRoom } from "@/lib/console/use-console-room";
import { useSettings } from "@/state/settings";
import { cabinetTokens, consoleRoomAttributes, type ConsoleWall } from "@/theme/console-room";
import { BUILTIN_THEMES, cssVarsFor } from "@/theme/registry";
import { glyphFamilyStore, type GlyphFamily } from "../core/pad-family";

export interface ConsoleTheme {
  /** Theme tokens for the player's room, as CSS variables. */
  style: CSSProperties;
  /** `data-console-*` attributes the stylesheet keys corners and density on. */
  attributes: Record<string, string>;
  wall: ConsoleWall;
}

/**
 * The Console's material: the player's theme, re-cut for the room the screen
 * sits in. Shared by the shell and the gates so the sign-in screen already
 * looks like the console it opens.
 */
export function useConsoleTheme(): ConsoleTheme {
  const { setTv, tokens, resolved } = useSettings();
  const [room] = useConsoleRoom();

  // The provider lifts text to TV contrast while the Console is mounted.
  useLayoutEffect(() => {
    setTv(true);
    return () => setTv(false);
  }, [setTv]);

  return useMemo(() => {
    const lightTokens = BUILTIN_THEMES.find((theme) => theme.id === "bauhaus")?.tokens ?? tokens;
    const darkTokens = BUILTIN_THEMES.find((theme) => theme.id === "speranza")?.tokens ?? tokens;
    return {
      style: cssVarsFor(cabinetTokens({ settings: room, tokens, lightTokens, darkTokens, mode: resolved })) as CSSProperties,
      attributes: consoleRoomAttributes(room) as Record<string, string>,
      wall: room.wall,
    };
  }, [room, tokens, resolved]);
}

/** Publishes the glyph set the legend must draw and returns it. */
export function useGlyphFamilySync(connected: boolean, family: PadFamily): GlyphFamily {
  const { lastInput } = useInput();
  const current: GlyphFamily = lastInput === "keyboard" || !connected ? "keyboard" : family;
  useLayoutEffect(() => {
    glyphFamilyStore.set(current);
  }, [current]);
  return current;
}

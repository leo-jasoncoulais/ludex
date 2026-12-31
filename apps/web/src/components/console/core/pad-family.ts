import type { PadFamily } from "@/lib/controller-identity";
import { createStore, useStore } from "./store";

/** The glyph set on screen: the pad in the player's hands, or the keyboard. */
export type GlyphFamily = PadFamily | "keyboard";

/**
 * Shared so the gates, which render before the Console API exists, still draw
 * the right buttons in their legend.
 */
export const glyphFamilyStore = createStore<GlyphFamily>("keyboard");

export function useGlyphFamily(): GlyphFamily {
  return useStore(glyphFamilyStore);
}

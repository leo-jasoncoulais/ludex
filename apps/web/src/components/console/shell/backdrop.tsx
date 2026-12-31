import { useEffect, useRef, useState } from "react";
import { ArtPlate, resolveArtCandidates } from "@/components/art/cover";
import { createStore, useStore } from "../core/store";

/** The artwork behind the current screen. Screens set it; the shell paints it. */
export interface BackdropArt {
  title: string;
  /** Key art; without one the wall draws the game's generated plate. */
  url: string | null;
}

export const backdropStore = createStore<BackdropArt | null>(null);

/** How long the ring must rest on a game before its artwork replaces the wall. */
export const BACKDROP_SETTLE_MS = 220;

const keyOf = (art: BackdropArt | null): string => (art ? `${art.title}\u0000${art.url ?? ""}` : "");

/**
 * Full-bleed key art with a two-layer crossfade.
 *
 * Two stacked plates trade opacity; nothing else animates and nothing is
 * blurred, so a 4K backdrop costs one composited layer. The new image is
 * decoded before it fades in, so the wall never flashes an empty frame. The
 * scrims on top are static gradients that guarantee text contrast whatever
 * the artwork is.
 */
export function Backdrop({ enabled }: { enabled: boolean }) {
  const requested = useStore(backdropStore);
  const [layers, setLayers] = useState<{ a: BackdropArt | null; b: BackdropArt | null; front: "a" | "b" }>({
    a: null,
    b: null,
    front: "a",
  });
  const shown = useRef("");

  useEffect(() => {
    const next = enabled ? requested : null;
    const key = keyOf(next);
    if (key === shown.current) return;
    let cancelled = false;
    const apply = () => {
      if (cancelled) return;
      shown.current = key;
      setLayers((current) =>
        current.front === "a" ? { ...current, b: next, front: "b" } : { ...current, a: next, front: "a" },
      );
    };
    const timer = window.setTimeout(() => {
      const source = next ? resolveArtCandidates(next.url)[0] : undefined;
      if (!source) {
        apply();
        return;
      }
      const image = new Image();
      image.decoding = "async";
      image.onload = apply;
      // A broken image still swaps: the plate falls back to the generated art.
      image.onerror = apply;
      image.src = source;
    }, BACKDROP_SETTLE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [requested, enabled]);

  const layer = (art: BackdropArt | null, front: boolean) => (
    <div className="cx-backdrop-layer" data-front={front && art ? "true" : "false"}>
      {art && <ArtPlate title={art.title} artUrl={art.url} className="cx-backdrop-art" />}
    </div>
  );

  return (
    <div className="cx-backdrop" aria-hidden="true" data-cx-backdrop={layers[layers.front] ? "art" : "plain"}>
      {layer(layers.a, layers.front === "a")}
      {layer(layers.b, layers.front === "b")}
      <div className="cx-backdrop-scrim" />
    </div>
  );
}

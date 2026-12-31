import { memo, type ReactNode } from "react";
import { ArtPlate } from "@/components/art/cover";
import { cn } from "@/lib/cn";
import type { GameSummary } from "@/lib/types";
import { Focusable, Scroller } from "./scope";
import { Meter } from "./controls";

export interface GameTileProps {
  game: Pick<GameSummary, "id" | "title" | "coverUrl" | "backgroundUrl">;
  /** `poster` is 2:3 box art, `wide` is 16:9 key art (the Continue rail). */
  shape?: "poster" | "wide";
  /** Small state mark in the corner: installed, update, favourite. */
  badge?: ReactNode;
  /** 0–1 while the game installs; `null` hides the meter. */
  progress?: number | null;
  /** Line under the title when focused ("Installed", "12 h played"). */
  caption?: string | null;
  autoFocus?: boolean;
  onPress: () => void;
  onFocused?: () => void;
  className?: string;
}

/**
 * A game, as a piece of artwork. The focused tile grows and takes the ring;
 * its title sits under the art so the cover itself stays clean.
 */
export const GameTile = memo(function GameTile({
  game,
  shape = "poster",
  badge,
  progress = null,
  caption,
  autoFocus,
  onPress,
  onFocused,
  className,
}: GameTileProps) {
  return (
    <Focusable
      className={cn("cx-tile", className)}
      data-shape={shape}
      data-game-id={game.id}
      aria-label={game.title}
      autoFocus={autoFocus}
      onPress={onPress}
      onFocused={onFocused}
    >
      <span className="cx-tile-art">
        <ArtPlate
          title={game.title}
          artUrl={shape === "wide" ? (game.backgroundUrl ?? game.coverUrl) : game.coverUrl}
          fallbackUrls={shape === "wide" ? [game.coverUrl] : [game.backgroundUrl]}
          className="cx-tile-plate"
        />
        {badge && <span className="cx-tile-badge">{badge}</span>}
        {progress !== null && (
          <span className="cx-tile-progress">
            <Meter value={progress} size="sm" />
          </span>
        )}
      </span>
      <span className="cx-tile-copy">
        <span className="cx-tile-title">{game.title}</span>
        {caption && <span className="cx-tile-caption">{caption}</span>}
      </span>
    </Focusable>
  );
});

/** A titled horizontal row. The focused tile stays pinned at the leading edge. */
export function Rail({
  title,
  count,
  children,
  className,
  "data-testid": testId,
}: {
  title: string;
  count?: number;
  children: ReactNode;
  className?: string;
  "data-testid"?: string;
}) {
  return (
    <section className={cn("cx-rail", className)} data-cx-snap="" data-testid={testId}>
      <h2 className="cx-rail-title">
        {title}
        {count !== undefined && <span className="cx-rail-count">{count}</span>}
      </h2>
      <Scroller axis="x" align="start" group contain className="cx-rail-scroller" trackClassName="cx-rail-track" aria-label={title}>
        {children}
      </Scroller>
    </section>
  );
}

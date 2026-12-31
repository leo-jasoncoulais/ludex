import { formatBytes, formatMinutes, formatRating, formatRelative, formatYear } from "@/lib/format";
import { t } from "@/lib/i18n";
import type { GameSummary } from "@/lib/types";
import type { LibrarySort, LibraryStatus } from "../../data/library-view";

export function statusLabel(status: LibraryStatus): string {
  switch (status) {
    case "all":
      return t("All games");
    case "installed":
      return t("Installed");
    case "notInstalled":
      return t("Not installed");
    case "favourites":
      return t("Favourites");
    case "updates":
      return t("Updates available");
  }
}

export function sortLabel(sort: LibrarySort): string {
  switch (sort) {
    case "title":
      return t("Title A–Z");
    case "recent":
      return t("Recently played");
    case "played":
      return t("Most played");
    case "released":
      return t("Recently released");
    case "size":
      return t("Largest first");
    case "rating":
      return t("Highest rated");
  }
}

/**
 * The line under the focused title. It answers the question the current sort
 * asks ("how long ago?", "how big?"), so the order on screen explains itself.
 */
export function tileCaption(sort: LibrarySort, game: GameSummary): string | null {
  switch (sort) {
    case "recent":
      return game.lastPlayedAt ? t("Last played {when}", { when: formatRelative(game.lastPlayedAt) }) : t("Never played");
    case "played": {
      const time = formatMinutes(game.minutesPlayed);
      return time ? t("{time} played", { time }) : t("Never played");
    }
    case "size":
      return game.totalSize ? formatBytes(game.totalSize) : null;
    case "rating": {
      const rating = formatRating(game.rating);
      return rating ? t("Rated {rating}", { rating }) : t("Not rated");
    }
    case "released":
    case "title": {
      const facts = [game.releaseDate ? formatYear(game.releaseDate) : null, game.genres?.[0] ?? null].filter(Boolean);
      return facts.length > 0 ? facts.join(" · ") : null;
    }
  }
}

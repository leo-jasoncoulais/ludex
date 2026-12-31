import { formatNumber, t } from "@/lib/i18n";
import {
  DEFAULT_LIBRARY_VIEW,
  LIBRARY_SORTS,
  hasFilters,
  type LibraryStatus,
  type LibraryView,
} from "../../data/library-view";
import { Row, Section, SelectedMark } from "../../ui/controls";
import { Overlay, Scroller } from "../../ui/scope";
import { sortLabel, statusLabel } from "./labels";

export type FilterSection = "status" | "sort" | "genre";

/**
 * "Filter & sort": the three choices of a library view on one sheet. A choice
 * applies at once (the grid behind re-cuts itself) and the sheet stays open,
 * so a player can set a status, a genre and an order in one visit. B closes.
 */
export function LibraryFilterSheet({
  view,
  statuses,
  counts,
  genres,
  section,
  onChange,
  onClose,
}: {
  view: LibraryView;
  /** Statuses this device can tell apart (no "Installed" in a browser). */
  statuses: readonly LibraryStatus[];
  counts: Record<LibraryStatus, number>;
  genres: readonly { genre: string; count: number }[];
  /** The section the ring opens in. */
  section: FilterSection;
  onChange: (next: LibraryView) => void;
  onClose: () => void;
}) {
  const filtered = hasFilters(view);
  const clear = () => onChange({ ...view, status: DEFAULT_LIBRARY_VIEW.status, genre: DEFAULT_LIBRARY_VIEW.genre });
  // A stored genre the library no longer has still shows, so it can be seen and dropped.
  const genreRows = view.genre !== null && !genres.some((item) => item.genre === view.genre)
    ? [{ genre: view.genre, count: 0 }, ...genres]
    : genres;

  return (
    <Overlay
      id="library-filters"
      variant="sheet"
      title={t("Filter & sort")}
      onClose={onClose}
      backLabel={t("Close")}
      shortcuts={{ x: filtered ? { label: t("Clear filters"), run: clear } : null }}
      data-testid="library-filter-sheet"
    >
      <Scroller axis="y" contain className="cx-choice-list cx-lib-filter-list">
        <Section title={t("Show")}>
          {statuses.map((status) => {
            const selected = view.status === status;
            return (
              <Row
                key={status}
                role="radio"
                aria-checked={selected}
                label={statusLabel(status)}
                value={formatNumber(counts[status])}
                trailing={selected ? <SelectedMark /> : <span className="cx-lib-mark-gap" />}
                autoFocus={section === "status" && selected}
                onPress={() => onChange({ ...view, status })}
                data-testid={`library-status-${status}`}
              />
            );
          })}
        </Section>
        <Section title={t("Sort by")}>
          {LIBRARY_SORTS.map((sort) => {
            const selected = view.sort === sort;
            return (
              <Row
                key={sort}
                role="radio"
                aria-checked={selected}
                label={sortLabel(sort)}
                trailing={selected ? <SelectedMark /> : <span className="cx-lib-mark-gap" />}
                autoFocus={section === "sort" && selected}
                onPress={() => onChange({ ...view, sort })}
                data-testid={`library-sort-${sort}`}
              />
            );
          })}
        </Section>
        <Section title={t("Genre")}>
          <Row
            role="radio"
            aria-checked={view.genre === null}
            label={t("All genres")}
            trailing={view.genre === null ? <SelectedMark /> : <span className="cx-lib-mark-gap" />}
            autoFocus={section === "genre" && view.genre === null}
            onPress={() => onChange({ ...view, genre: null })}
          />
          {genreRows.map(({ genre, count }) => {
            const selected = view.genre === genre;
            return (
              <Row
                key={genre}
                role="radio"
                aria-checked={selected}
                label={genre}
                value={formatNumber(count)}
                trailing={selected ? <SelectedMark /> : <span className="cx-lib-mark-gap" />}
                autoFocus={section === "genre" && selected}
                onPress={() => onChange({ ...view, genre })}
              />
            );
          })}
        </Section>
      </Scroller>
    </Overlay>
  );
}

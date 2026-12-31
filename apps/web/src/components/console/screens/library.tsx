import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpDown, Check, LayoutGrid, Library, ListFilter, Search, Settings2, Tags } from "lucide-react";
import { useInstalledMap, useLibraryGames, useUpdateMap } from "@/lib/hooks";
import { formatNumber, t, tn } from "@/lib/i18n";
import { installsAvailable } from "@/lib/install";
import { consolePathFor } from "@/lib/console/routes";
import type { GameSummary } from "@/lib/types";
import { useConsole, useScreenActive } from "../core/context";
import {
  DEFAULT_LIBRARY_VIEW,
  LIBRARY_STATUSES,
  LIBRARY_VIEW_STORAGE_KEY,
  applyLibraryView,
  hasFilters,
  libraryGenres,
  parseLibraryView,
  serializeLibraryView,
  statusCounts,
  viewNeedsFullLibrary,
  type LibraryStatus,
  type LibraryView,
} from "../data/library-view";
import { TopBar } from "../shell/top-bar";
import { Button, EmptyState, Spinner } from "../ui/controls";
import { Focusable, Screen, Scroller } from "../ui/scope";
import { LibraryFilterSheet, type FilterSection } from "./library/filter-sheet";
import { GameGrid, type GameGridHandle } from "./library/game-grid";
import { sortLabel, statusLabel, tileCaption } from "./library/labels";
import { useOpener } from "./library/use-opener";

/* --------------------------------------------------------------------------
   Library.

   Every game, as a wall of posters. The heading and the filter strip are the
   first thing in the scroll track: they are there when the screen opens and
   get out of the way as soon as the ring goes down into the grid. X opens
   "Filter & sort" from anywhere, the triggers page through the wall, and B
   climbs back to the top before it leaves.
   -------------------------------------------------------------------------- */

function readStoredView(): LibraryView {
  try {
    return parseLibraryView(window.localStorage.getItem(LIBRARY_VIEW_STORAGE_KEY));
  } catch {
    return DEFAULT_LIBRARY_VIEW;
  }
}

/** Stable sets out of the per-render maps the hooks return. */
function useIdSet(map: ReadonlyMap<number, unknown>): ReadonlySet<number> {
  const key = [...map.keys()].join(",");
  return useMemo(() => new Set(key ? key.split(",").map(Number) : []), [key]);
}

interface FocusedTile {
  game: GameSummary;
  row: number;
}

export function LibraryScreen() {
  const { nav, setBackdrop, cue } = useConsole();
  const active = useScreenActive();
  const library = useLibraryGames();
  const installed = useIdSet(useInstalledMap());
  const updates = useIdSet(useUpdateMap());

  /* --------------------------------- view --------------------------------- */

  const [view, setView] = useState<LibraryView>(readStoredView);
  const changeView = useCallback((next: LibraryView) => {
    setView(next);
    try {
      window.localStorage.setItem(LIBRARY_VIEW_STORAGE_KEY, serializeLibraryView(next));
    } catch {
      /* private mode: the view simply does not persist */
    }
  }, []);

  const local = useMemo(() => ({ installed, updates }), [installed, updates]);
  const shown = useMemo(() => applyLibraryView(library.items, view, local), [library.items, view, local]);
  const genres = useMemo(() => libraryGenres(library.items), [library.items]);
  const counts = useMemo(() => statusCounts(library.items, view.genre, local), [library.items, view.genre, local]);

  // Statuses this device can tell apart; the current one always stays offered.
  const statuses = useMemo<LibraryStatus[]>(
    () =>
      LIBRARY_STATUSES.filter((status) => {
        if (status === view.status) return true;
        if (status === "installed" || status === "notInstalled") return installsAvailable();
        if (status === "updates") return updates.size > 0;
        return true;
      }),
    [view.status, updates.size],
  );

  /* -------------------------------- loading ------------------------------- */

  const { hasNextPage, isFetchingNextPage, fetchNextPage, isError } = library;
  const needAll = viewNeedsFullLibrary(view);
  // A filtered or re-sorted view is cut here, so it wants every page.
  useEffect(() => {
    if (active && needAll && hasNextPage && !isFetchingNextPage && !isError) void fetchNextPage();
  }, [active, needAll, hasNextPage, isFetchingNextPage, isError, fetchNextPage]);
  const onNearEnd = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage && !isError) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, isError, fetchNextPage]);

  /* --------------------------------- focus -------------------------------- */

  const gridRef = useRef<GameGridHandle>(null);
  const [focused, setFocused] = useState<FocusedTile | null>(null);
  const [inGrid, setInGrid] = useState(false);
  const onFocusGame = useCallback((game: GameSummary, _index: number, row: number) => {
    setFocused((current) => (current && current.game === game && current.row === row ? current : { game, row }));
  }, []);
  const onFrameFocus = useCallback((event: React.FocusEvent<HTMLDivElement>) => {
    const target = event.target;
    setInGrid(target instanceof Element && target.closest("[data-cx-grid]") !== null);
  }, []);

  // The wall follows the ring, a beat late so a held stick does not decode
  // forty backdrops on its way down.
  const artGame = focused && shown.includes(focused.game) ? focused.game : (shown[0] ?? null);
  const artTitle = artGame?.title ?? null;
  const artUrl = artGame ? (artGame.backgroundUrl ?? artGame.coverUrl ?? null) : null;
  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => setBackdrop(artTitle === null ? null : { title: artTitle, url: artUrl }), 180);
    return () => window.clearTimeout(timer);
  }, [active, artTitle, artUrl, setBackdrop]);

  const open = useCallback((game: GameSummary) => nav.go(consolePathFor("game", { gameId: game.id })), [nav]);
  const caption = useCallback((game: GameSummary) => tileCaption(view.sort, game), [view.sort]);

  /* --------------------------------- sheet -------------------------------- */

  const [sheet, setSheet] = useState<FilterSection | null>(null);
  const markOpener = useOpener(sheet !== null);
  const openSheet = useCallback(
    (section: FilterSection) => {
      markOpener();
      cue("openGroup");
      setSheet(section);
    },
    [cue, markOpener],
  );

  /* -------------------------------- render -------------------------------- */

  const total = library.total;
  const loadedAll = !hasNextPage;
  const loading = library.isPending;
  const failed = library.isError && library.items.length === 0;
  const emptyLibrary = !loading && !failed && library.items.length === 0;
  const ready = !loading && !failed && !emptyLibrary;
  const filtered = hasFilters(view);
  const resetKey = `${view.status}|${view.genre ?? ""}|${view.sort}`;
  const deep = inGrid && focused !== null && focused.row > 0;

  const countLine = !ready
    ? null
    : needAll && !loadedAll
      ? t("Loading the whole library… {loaded} of {total}", { loaded: formatNumber(library.items.length), total: formatNumber(total) })
      : filtered
        ? t("{shown} of {total} games", { shown: formatNumber(shown.length), total: formatNumber(total) })
        : tn(total, "1 game", "{count} games");

  const page = (direction: -1 | 1) => {
    if (gridRef.current?.page(direction)) cue("move");
  };

  return (
    <Screen
      id="library"
      aria-label={t("Library")}
      confirmLabel={inGrid ? t("Details") : undefined}
      onBack={deep ? () => void gridRef.current?.focusIndex(0) : undefined}
      backLabel={deep ? t("Back to top") : undefined}
      shortcuts={
        ready
          ? {
              x: { label: t("Filter & sort"), run: () => openSheet("status") },
              lt: shown.length > 0 ? { label: t("Page"), run: () => page(-1), repeat: true } : null,
              rt: shown.length > 0 ? { label: t("Page"), run: () => page(1), repeat: true } : null,
            }
          : undefined
      }
    >
      <div className="cx-lib-frame" onFocus={onFrameFocus}>
        <TopBar />
        {loading ? (
          <div className="cx-empty">
            <Spinner label={t("Opening the library")} />
          </div>
        ) : failed ? (
          <EmptyState
            icon={<Library aria-hidden="true" />}
            title={t("The library did not load")}
            message={t("The server did not answer. Check that it is running, then try again.")}
          >
            <Button variant="primary" size="lg" autoFocus onPress={() => void library.refetch()}>
              {t("Try again")}
            </Button>
          </EmptyState>
        ) : emptyLibrary ? (
          <EmptyState
            icon={<Library aria-hidden="true" />}
            title={t("Your library is empty")}
            message={t("Add a library folder and scan it to see your games here.")}
          >
            <Button
              variant="primary"
              size="lg"
              autoFocus
              icon={<Settings2 aria-hidden="true" />}
              onPress={() => nav.switchTab("settings", consolePathFor("settings", { section: "library" }))}
            >
              {t("Library settings")}
            </Button>
          </EmptyState>
        ) : (
          <Scroller axis="y" align="start" className="cx-lib-scroller" trackClassName="cx-lib-track">
            <div className="cx-lib-sheet" data-cx-snap="">
              <header className="cx-lib-head">
                <div className="cx-lib-heading">
                  <h1 className="cx-page-title">{t("Library")}</h1>
                  <p className="cx-page-sub" data-testid="library-count" aria-live="polite">
                    {countLine}
                  </p>
                </div>
                <div className="cx-page-tools" data-cx-contain="x">
                  <Button icon={<Search aria-hidden="true" />} onPress={() => nav.go(consolePathFor("search"))} data-testid="library-search">
                    {t("Search")}
                  </Button>
                  <Button icon={<LayoutGrid aria-hidden="true" />} onPress={() => nav.go(consolePathFor("collections"))} data-testid="library-collections">
                    {t("Collections")}
                  </Button>
                </div>
              </header>

              <div className="cx-lib-filters" data-cx-group="" role="toolbar" aria-label={t("Filters")}>
                <div className="cx-chips" role="radiogroup" aria-label={t("Show")}>
                  {statuses.map((status) => (
                    <Focusable
                      key={status}
                      className="cx-chip"
                      role="radio"
                      aria-checked={view.status === status}
                      data-on={view.status === status ? "true" : undefined}
                      data-cx-entry={view.status === status ? "" : undefined}
                      data-testid={`library-chip-${status}`}
                      onPress={() => changeView({ ...view, status })}
                    >
                      {view.status === status && <Check aria-hidden="true" />}
                      {statusLabel(status)}
                    </Focusable>
                  ))}
                </div>
                <div className="cx-chips cx-lib-pickers">
                  <Focusable
                    className="cx-chip"
                    data-on={view.sort !== DEFAULT_LIBRARY_VIEW.sort ? "true" : undefined}
                    data-testid="library-chip-sort"
                    onPress={() => openSheet("sort")}
                  >
                    <ArrowUpDown aria-hidden="true" />
                    {sortLabel(view.sort)}
                  </Focusable>
                  <Focusable
                    className="cx-chip"
                    data-on={view.genre !== null ? "true" : undefined}
                    data-testid="library-chip-genre"
                    onPress={() => openSheet("genre")}
                  >
                    <Tags aria-hidden="true" />
                    {view.genre ?? t("All genres")}
                  </Focusable>
                </div>
              </div>

              {shown.length === 0 ? (
                needAll && !loadedAll && !isError ? (
                  <div className="cx-empty cx-lib-empty">
                    <Spinner label={t("Loading the whole library")} />
                  </div>
                ) : (
                  <div className="cx-lib-empty">
                    <EmptyState
                      icon={<ListFilter aria-hidden="true" />}
                      title={t("No games match these filters")}
                      message={
                        view.status === "installed"
                          ? t("Nothing is installed on this machine yet.")
                          : view.status === "favourites"
                            ? t("Mark a game as a favourite on its page and it shows up here.")
                            : view.status === "updates"
                              ? t("Every installed game is up to date.")
                              : undefined
                      }
                    >
                      <Button variant="primary" size="lg" autoFocus onPress={() => changeView({ ...view, status: "all", genre: null })} data-testid="library-clear">
                        {t("Clear filters")}
                      </Button>
                    </EmptyState>
                  </div>
                )
              ) : (
                <GameGrid
                  games={shown}
                  installed={installed}
                  updates={updates}
                  autoFocus
                  resetKey={resetKey}
                  caption={caption}
                  onOpen={open}
                  onFocusGame={onFocusGame}
                  onNearEnd={onNearEnd}
                  handleRef={gridRef}
                  aria-label={t("Games")}
                />
              )}

              {shown.length > 0 && isFetchingNextPage && (
                <div className="cx-lib-more">
                  <Spinner label={t("Loading more games")} />
                </div>
              )}
              {isError && library.items.length > 0 && (
                <div className="cx-lib-more">
                  <p className="cx-page-sub">{t("The rest of the library did not load.")}</p>
                  <Button onPress={() => void fetchNextPage()}>{t("Try again")}</Button>
                </div>
              )}
            </div>
          </Scroller>
        )}
      </div>
      {sheet !== null && (
        <LibraryFilterSheet
          view={view}
          statuses={statuses}
          counts={counts}
          genres={genres}
          section={sheet}
          onChange={changeView}
          onClose={() => setSheet(null)}
        />
      )}
    </Screen>
  );
}

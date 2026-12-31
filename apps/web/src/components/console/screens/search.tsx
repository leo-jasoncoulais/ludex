import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Delete, History, Keyboard, Search, SearchX, Space, Trash2, WifiOff } from "lucide-react";
import { api } from "@/lib/api";
import { useInstalledMap, useUpdateMap } from "@/lib/hooks";
import { t, tn } from "@/lib/i18n";
import { qk } from "@/lib/query-keys";
import { consolePathFor } from "@/lib/console/routes";
import type { GameSummary } from "@/lib/types";
import { useConsole, useScreenActive } from "../core/context";
import { focusElement } from "../core/focus";
import {
  RECENT_SEARCHES_STORAGE_KEY,
  SEARCH_DEBOUNCE_MS,
  SEARCH_QUERY_MAX,
  SEARCH_RESULT_LIMIT,
  applySearchEdit,
  forgetSearch,
  normalizeQuery,
  parseRecentSearches,
  rememberSearch,
  searchKeyRows,
  type SearchEdit,
} from "../data/library-search";
import { Button, EmptyState, Row, Section, Spinner } from "../ui/controls";
import { Focusable, Screen, Scroller } from "../ui/scope";
import { GameGrid, type GameGridHandle } from "./library/game-grid";
import { tileCaption } from "./library/labels";

/* --------------------------------------------------------------------------
   Search.

   Typing from a sofa: a compact A–Z key grid on the left that never leaves
   the screen, live results on the right. The query is edited by the keys, by
   X (delete) and Y (space), or by a real keyboard if one is plugged in; the
   full on-screen keyboard is one press away for accents and symbols. Right
   from the keys enters the results, A opens the game.
   -------------------------------------------------------------------------- */

const KEY_ROWS = searchKeyRows();

function readRecent(): string[] {
  try {
    return parseRecentSearches(window.localStorage.getItem(RECENT_SEARCHES_STORAGE_KEY));
  } catch {
    return [];
  }
}

function writeRecent(list: readonly string[]): void {
  try {
    window.localStorage.setItem(RECENT_SEARCHES_STORAGE_KEY, JSON.stringify(list));
  } catch {
    /* private mode: recent searches last for the session only */
  }
}

function useIdSet(map: ReadonlyMap<number, unknown>): ReadonlySet<number> {
  const key = [...map.keys()].join(",");
  return useMemo(() => new Set(key ? key.split(",").map(Number) : []), [key]);
}

type Zone = "keys" | "field" | "results" | "other";

export function SearchScreen() {
  const { nav, keyboard, setBackdrop, pad } = useConsole();
  const active = useScreenActive();
  const installed = useIdSet(useInstalledMap());
  const updates = useIdSet(useUpdateMap());

  /* --------------------------------- query -------------------------------- */

  const [query, setQuery] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => {
    const next = normalizeQuery(query);
    // An emptied field answers at once; a growing one waits for the thumb.
    if (!next) {
      setTerm("");
      return;
    }
    const timer = window.setTimeout(() => setTerm(next), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [query]);

  const search = useQuery({
    queryKey: qk.games.list("console-search", { q: term, limit: SEARCH_RESULT_LIMIT }),
    queryFn: () => api.listGames({ q: term, limit: SEARCH_RESULT_LIMIT }),
    enabled: term.length > 0,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  const results = useMemo(() => (term ? (search.data?.items ?? []) : []), [term, search.data]);
  const total = term ? (search.data?.total ?? 0) : 0;
  const waiting = normalizeQuery(query) !== term || search.isFetching;

  const [recent, setRecent] = useState<string[]>(readRecent);
  const saveRecent = useCallback((next: string[]) => {
    setRecent(next);
    writeRecent(next);
  }, []);

  /* --------------------------------- focus -------------------------------- */

  const gridRef = useRef<GameGridHandle>(null);
  const fieldRef = useRef<HTMLElement>(null);
  const [zone, setZone] = useState<Zone>("keys");
  // True between a key typed on a real keyboard and the next move: Enter then
  // means "show me the results", not "press the key under the ring".
  const [typed, setTyped] = useState(false);
  // A recent search was picked: its row is gone, so the ring waits on the
  // field and steps into the results when they arrive, unless the player moves.
  const [wantResults, setWantResults] = useState(false);
  const [focusedGame, setFocusedGame] = useState<GameSummary | null>(null);

  const onFrameFocus = useCallback((event: React.FocusEvent<HTMLDivElement>) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    setZone(
      target.closest("[data-cx-grid]")
        ? "results"
        : target.closest("[data-search-keys]")
          ? "keys"
          : target.closest("[data-search-field]")
            ? "field"
            : "other",
    );
  }, []);

  const edit = useCallback((change: SearchEdit) => setQuery((current) => applySearchEdit(current, change)), []);
  const pressKey = (change: SearchEdit) => {
    setTyped(false);
    edit(change);
  };

  const openKeyboard = () => {
    void keyboard({ title: t("Search the library"), value: query, placeholder: t("Type a title"), maxLength: SEARCH_QUERY_MAX, submitLabel: t("Search") }).then(
      (value) => {
        if (value !== null) setQuery(value.slice(0, SEARCH_QUERY_MAX));
        focusElement(fieldRef.current, { instant: true });
      },
    );
  };

  useEffect(() => {
    if (!wantResults || !term || search.isPlaceholderData || search.data === undefined) return;
    setWantResults(false);
    if (results.length > 0) gridRef.current?.focusIndex(0);
  }, [wantResults, term, results, search.data, search.isPlaceholderData]);

  const open = useCallback(
    (game: GameSummary) => {
      const current = normalizeQuery(query);
      if (current) saveRecent(rememberSearch(readRecent(), current));
      nav.go(consolePathFor("game", { gameId: game.id }));
    },
    [nav, query, saveRecent],
  );
  const onFocusGame = useCallback((game: GameSummary) => setFocusedGame(game), []);
  const caption = useCallback((game: GameSummary) => tileCaption("title", game), []);

  const artGame = zone === "results" && focusedGame && results.includes(focusedGame) ? focusedGame : null;
  const artTitle = artGame?.title ?? null;
  const artUrl = artGame ? (artGame.backgroundUrl ?? artGame.coverUrl ?? null) : null;
  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => setBackdrop(artTitle === null ? null : { title: artTitle, url: artUrl }), 180);
    return () => window.clearTimeout(timer);
  }, [active, artTitle, artUrl, setBackdrop]);

  /* -------------------------------- render -------------------------------- */

  // With a real keyboard the letters X and Y type themselves, so the legend
  // must not promise them as buttons.
  const padHints = pad.family !== "keyboard";
  // After real typing A/Enter jumps to the results; while there are none it
  // does nothing, and the legend says nothing.
  const confirmLabel =
    typed && zone !== "results"
      ? results.length > 0 && !waiting
        ? t("Results")
        : null
      : zone === "results"
        ? t("Details")
        : zone === "keys"
          ? t("Type")
          : zone === "field"
            ? t("Keyboard")
            : undefined;

  return (
    <Screen
      id="search"
      aria-label={t("Search")}
      confirmLabel={confirmLabel}
      shortcuts={{
        x: { label: padHints ? t("Delete") : undefined, run: () => pressKey({ kind: "backspace" }), repeat: true },
        y: { label: padHints ? t("Space") : undefined, run: () => pressKey({ kind: "space" }) },
      }}
      onMove={() => {
        if (typed) setTyped(false);
        if (wantResults) setWantResults(false);
        return false;
      }}
      onType={(key) => {
        if (key === "Enter") {
          // After typing on real keys, Enter goes to the results (once there
          // are some) instead of pressing the on-screen key under the ring.
          if (!typed || zone === "results") return false;
          if (results.length > 0 && !waiting && gridRef.current?.focusIndex(0)) setTyped(false);
          return true;
        }
        if (key === "Backspace") edit({ kind: "backspace" });
        else if (key === " ") edit({ kind: "space" });
        else edit({ kind: "char", char: key });
        setTyped(true);
        return true;
      }}
    >
      <div className="cx-search" onFocus={onFrameFocus}>
        <section className="cx-search-pad" aria-label={t("Search")}>
          <h1 className="cx-page-title">{t("Search")}</h1>
          <Focusable
            ref={fieldRef}
            className="cx-search-field"
            data-search-field=""
            data-empty={query ? undefined : "true"}
            data-testid="search-field"
            aria-label={query ? t("Search: {query}", { query }) : t("Search the library")}
            onPress={openKeyboard}
          >
            <Search className="cx-search-field-icon" aria-hidden="true" />
            <span className="cx-search-value">{query || t("Type a title")}</span>
            <span className="cx-osk-caret" aria-hidden="true" />
            <Keyboard className="cx-search-field-more" aria-hidden="true" />
          </Focusable>
          <div className="cx-search-keys" data-search-keys="" data-cx-group="" role="group" aria-label={t("On-screen keyboard")}>
            {KEY_ROWS.map((row, rowIndex) => (
              <div className="cx-search-row" key={rowIndex}>
                {row.map((char) => (
                  <Focusable
                    key={char}
                    className="cx-key"
                    data-search-key={char}
                    autoFocus={char === "a"}
                    onPress={() => pressKey({ kind: "char", char })}
                  >
                    {char.toUpperCase()}
                  </Focusable>
                ))}
              </div>
            ))}
            <div className="cx-search-row" data-kind="actions">
              <Focusable className="cx-key" data-wide="2" data-search-key="space" aria-label={t("Space")} onPress={() => pressKey({ kind: "space" })}>
                <Space aria-hidden="true" />
              </Focusable>
              <Focusable className="cx-key" data-wide="2" data-search-key="backspace" aria-label={t("Delete")} onPress={() => pressKey({ kind: "backspace" })}>
                <Delete aria-hidden="true" />
              </Focusable>
              <Focusable className="cx-key cx-search-clear" data-wide="2" data-search-key="clear" onPress={() => pressKey({ kind: "clear" })}>
                {t("Clear")}
              </Focusable>
            </div>
          </div>
        </section>

        <section className="cx-search-results" aria-label={t("Results")} aria-live="polite">
          {!term ? (
            recent.length > 0 ? (
              <Scroller axis="y" className="cx-search-scroller" group>
                <Section title={t("Recent searches")}>
                  {recent.map((item, index) => (
                    <Row
                      key={item}
                      icon={<History aria-hidden="true" />}
                      label={item}
                      data-testid={`search-recent-${index}`}
                      onPress={() => {
                        setQuery(item);
                        setTerm(normalizeQuery(item));
                        setTyped(false);
                        setWantResults(true);
                        focusElement(fieldRef.current, { instant: true });
                      }}
                    />
                  ))}
                  <Row
                    kind="action"
                    icon={<Trash2 aria-hidden="true" />}
                    label={t("Clear recent searches")}
                    className="cx-search-forget"
                    data-testid="search-recent-clear"
                    onPress={() => saveRecent([])}
                  />
                </Section>
              </Scroller>
            ) : (
              <EmptyState
                icon={<Search aria-hidden="true" />}
                title={t("Search the library")}
                message={t("Pick letters on the left, or type on a keyboard. Results show up as you go.")}
              />
            )
          ) : search.isError ? (
            <EmptyState
              icon={<WifiOff aria-hidden="true" />}
              title={t("The search did not go through")}
              message={t("The server did not answer. Check that it is running, then try again.")}
            >
              <Button variant="primary" size="lg" onPress={() => void search.refetch()} data-testid="search-retry">
                {t("Try again")}
              </Button>
            </EmptyState>
          ) : search.data === undefined ? (
            <div className="cx-empty">
              <Spinner label={t("Searching")} />
            </div>
          ) : results.length === 0 ? (
            <EmptyState
              icon={<SearchX aria-hidden="true" />}
              title={t("No games match")}
              message={t("Nothing in the library is called “{query}”. Check the spelling or try fewer letters.", { query: term })}
            >
              {recent.includes(term) && (
                <Button onPress={() => saveRecent(forgetSearch(recent, term))}>{t("Forget this search")}</Button>
              )}
            </EmptyState>
          ) : (
            <Scroller axis="y" align="start" className="cx-search-scroller">
              <div className="cx-search-sheet" data-cx-snap="" data-stale={waiting ? "true" : undefined}>
                <p className="cx-search-count" data-testid="search-count">
                  {total > results.length
                    ? t("First {shown} of {total} games", { shown: results.length, total })
                    : tn(results.length, "1 game", "{count} games")}
                </p>
                <GameGrid
                  games={results}
                  installed={installed}
                  updates={updates}
                  minTile={196}
                  resetKey={term}
                  caption={caption}
                  onOpen={open}
                  onFocusGame={onFocusGame}
                  handleRef={gridRef}
                  aria-label={t("Results")}
                />
              </div>
            </Scroller>
          )}
        </section>
      </div>
    </Screen>
  );
}

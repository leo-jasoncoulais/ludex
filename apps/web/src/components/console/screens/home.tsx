import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { ArrowDownToLine, ArrowRight, CircleArrowUp, HardDrive, Library, Settings2, Star } from "lucide-react";
import { formatBytes, formatMinutes, formatRelative, formatYear } from "@/lib/format";
import { useInstalledGames, useLibraryGames, useRecentGames, useUpdateMap } from "@/lib/hooks";
import { t, tn } from "@/lib/i18n";
import { consolePathFor } from "@/lib/console/routes";
import { useJob } from "@/state/downloads";
import { jobPercent } from "@/lib/install-action";
import { useConsole, useScreenActive } from "../core/context";
import { buildHomeRails, type HomeEntry, type HomeRail, type HomeRailId } from "../data/home-rails";
import { useHomePrefs } from "../data/settings-home";
import { TopBar } from "../shell/top-bar";
import { Button, EmptyState, MetaLine, Spinner, Tag } from "../ui/controls";
import { Focusable, Screen, Scroller } from "../ui/scope";
import { GameTile, Rail } from "../ui/tile";

/* --------------------------------------------------------------------------
   Home.

   One screen, one job: get back into a game. The wall shows the artwork of
   the tile under the ring, the hero names it, and A plays it when it is
   installed. Everything else (details, the full library) is one press away.
   -------------------------------------------------------------------------- */

function railTitle(id: HomeRailId): string {
  switch (id) {
    case "continue":
      return t("Continue playing");
    case "installed":
      return t("Installed");
    case "favourites":
      return t("Favourites");
    case "updates":
      return t("Updates available");
    case "library":
      return t("Ready to install");
  }
}

interface Focus {
  rail: HomeRailId;
  entry: HomeEntry;
}

export function HomeScreen() {
  const { nav, launch, setBackdrop, session } = useConsole();
  const active = useScreenActive();
  const library = useLibraryGames();
  const installed = useInstalledGames();
  const recent = useRecentGames(12);
  const updateMap = useUpdateMap();
  const updateKey = [...updateMap.keys()].join(",");

  const prefs = useHomePrefs();

  const rails = useMemo(
    () =>
      buildHomeRails({
        library: library.items,
        installed: installed.data ?? [],
        recent: recent.data ?? [],
        updates: new Set(updateKey ? updateKey.split(",").map(Number) : []),
      }).filter((rail) => prefs.rails[rail.id]),
    [library.items, installed.data, recent.data, updateKey, prefs.rails],
  );

  const [focus, setFocus] = useState<Focus | null>(null);
  // The hero follows the ring; before the first focus it shows the lead tile.
  const shown = useMemo<Focus | null>(() => {
    if (focus) {
      const rail = rails.find((item) => item.id === focus.rail);
      const entry = rail?.entries.find((item) => item.game.id === focus.entry.game.id);
      if (rail && entry) return { rail: rail.id, entry };
    }
    const first = rails[0];
    return first?.entries[0] ? { rail: first.id, entry: first.entries[0] } : null;
  }, [focus, rails]);

  const artTitle = shown?.entry.game.title ?? null;
  const artUrl = shown ? (shown.entry.game.backgroundUrl ?? shown.entry.game.coverUrl ?? null) : null;
  const wall = prefs.artworkWall;
  useEffect(() => {
    if (active) setBackdrop(artTitle === null || !wall ? null : { title: artTitle, url: artUrl });
  }, [active, artTitle, artUrl, wall, setBackdrop]);

  const open = useCallback((entry: HomeEntry) => nav.go(consolePathFor("game", { gameId: entry.game.id })), [nav]);
  const press = useCallback(
    (entry: HomeEntry) => {
      // One press resumes: an installed game starts, anything else opens its page.
      if (entry.installed) launch(entry.game);
      else nav.go(consolePathFor("game", { gameId: entry.game.id }));
    },
    [launch, nav],
  );
  const onFocus = useCallback((rail: HomeRailId, entry: HomeEntry) => setFocus({ rail, entry }), []);

  const loading = library.isPending && (installed.isPending || installed.data === undefined);
  const empty = !loading && rails.length === 0;
  const playable = Boolean(shown?.entry.installed);
  const focusedRailIndex = shown ? rails.findIndex((rail) => rail.id === shown.rail) : 0;

  return (
    <Screen
      id="home"
      aria-label={t("Home")}
      onBack={null}
      confirmLabel={shown ? (playable ? t("Play") : t("Details")) : undefined}
      shortcuts={{
        x: shown && playable ? { label: t("Details"), run: () => open(shown.entry) } : null,
      }}
    >
      <TopBar />
      {loading ? (
        <div className="cx-empty">
          <Spinner label={t("Opening the library")} />
        </div>
      ) : empty ? (
        <EmptyState
          icon={<Library aria-hidden="true" />}
          title={t("Your library is empty")}
          message={
            library.isError
              ? t("The server did not answer")
              : t("Add a library folder and scan it to see your games here.")
          }
        >
          <Button variant="primary" size="lg" autoFocus icon={<Settings2 aria-hidden="true" />} onPress={() => nav.switchTab("settings", consolePathFor("settings", { section: "library" }))}>
            {t("Library settings")}
          </Button>
          {library.isError && (
            <Button size="lg" onPress={() => void library.refetch()}>
              {t("Try again")}
            </Button>
          )}
        </EmptyState>
      ) : (
        <>
          <Hero focus={shown} running={shown ? session.runningGame?.gameId === shown.entry.game.id : false} />
          <Scroller axis="y" align="start" className="cx-home-rails">
            {rails.map((rail, index) => (
              <HomeRailRow
                key={rail.id}
                rail={rail}
                past={index < focusedRailIndex}
                lead={index === 0}
                onFocus={onFocus}
                onPress={press}
                onMore={() => nav.switchTab("library")}
              />
            ))}
          </Scroller>
        </>
      )}
    </Screen>
  );
}

/* ---------------------------------- hero ---------------------------------- */

function Hero({ focus, running }: { focus: Focus | null; running: boolean }) {
  if (!focus) return <div className="cx-hero" />;
  const { game, installed, update } = focus.entry;
  const played = formatMinutes(game.minutesPlayed);
  const last = game.lastPlayedAt ? formatRelative(game.lastPlayedAt) : null;
  return (
    <div className="cx-hero" data-testid="home-hero">
      {/* Keyed so the copy re-enters when the ring lands on another game. */}
      <div className="cx-hero-copy" key={game.id}>
        <p className="cx-hero-eyebrow">{railTitle(focus.rail)}</p>
        <h1 className="cx-hero-title" data-long={game.title.length > 26 ? "true" : undefined} data-testid="home-hero-title">
          {game.title}
        </h1>
        <MetaLine
          items={[
            game.releaseDate ? formatYear(game.releaseDate) : null,
            game.genres?.slice(0, 2).join(", "),
            played ? t("{time} played", { time: played }) : null,
            last ? t("Last played {when}", { when: last }) : null,
            !installed && game.totalSize ? formatBytes(game.totalSize) : null,
          ]}
        />
        <div className="cx-hero-actions">
          {running ? (
            <Tag tone="signal">{t("Running")}</Tag>
          ) : installed ? (
            <Tag tone="ok" icon={<HardDrive aria-hidden="true" />}>
              {t("Installed")}
            </Tag>
          ) : (
            <Tag icon={<ArrowDownToLine aria-hidden="true" />}>{t("Not installed")}</Tag>
          )}
          {update && (
            <Tag tone="warn" icon={<CircleArrowUp aria-hidden="true" />}>
              {t("Update available")}
            </Tag>
          )}
          {game.bookmarked && (
            <Tag icon={<Star aria-hidden="true" />}>{t("Favourite")}</Tag>
          )}
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------- rails --------------------------------- */

const HomeRailRow = memo(function HomeRailRow({
  rail,
  past,
  lead,
  onFocus,
  onPress,
  onMore,
}: {
  rail: HomeRail;
  past: boolean;
  lead: boolean;
  onFocus: (rail: HomeRailId, entry: HomeEntry) => void;
  onPress: (entry: HomeEntry) => void;
  onMore: () => void;
}) {
  return (
    <div className="cx-rail-slot" data-past={past ? "true" : undefined} data-cx-snap="">
      <Rail title={railTitle(rail.id)} count={rail.entries.length + rail.more} data-testid={`home-rail-${rail.id}`}>
        {rail.entries.map((entry, index) => (
          <HomeTile
            key={entry.game.id}
            rail={rail.id}
            entry={entry}
            wide={rail.id === "continue"}
            autoFocus={lead && index === 0}
            onFocus={onFocus}
            onPress={onPress}
          />
        ))}
        {rail.more > 0 && (
          <Focusable className="cx-tile cx-tile-more" data-shape={rail.id === "continue" ? "wide" : "poster"} onPress={onMore}>
            <span className="cx-tile-art">
              <span className="cx-tile-more-copy">
                <ArrowRight aria-hidden="true" />
                {tn(rail.more, "1 more", "{count} more")}
              </span>
            </span>
          </Focusable>
        )}
      </Rail>
    </div>
  );
});

const HomeTile = memo(function HomeTile({
  rail,
  entry,
  wide,
  autoFocus,
  onFocus,
  onPress,
}: {
  rail: HomeRailId;
  entry: HomeEntry;
  wide: boolean;
  autoFocus: boolean;
  onFocus: (rail: HomeRailId, entry: HomeEntry) => void;
  onPress: (entry: HomeEntry) => void;
}) {
  const job = useJob(entry.game.id);
  const percent = job ? jobPercent(job) : null;
  const handleFocus = useCallback(() => onFocus(rail, entry), [onFocus, rail, entry]);
  const handlePress = useCallback(() => onPress(entry), [onPress, entry]);
  return (
    <GameTile
      game={entry.game}
      shape={wide ? "wide" : "poster"}
      autoFocus={autoFocus}
      progress={job ? (percent === null ? null : percent / 100) : null}
      badge={
        entry.update ? (
          <span data-tone="signal">
            <CircleArrowUp aria-hidden="true" />
          </span>
        ) : entry.installed && rail !== "continue" && rail !== "installed" ? (
          <span data-tone="ok">
            <HardDrive aria-hidden="true" />
          </span>
        ) : undefined
      }
      onFocused={handleFocus}
      onPress={handlePress}
    />
  );
});

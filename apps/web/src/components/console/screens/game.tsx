import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Gamepad2, HardDrive, Info, RotateCw, Save, SearchX, SlidersHorizontal, WifiOff } from "lucide-react";
import { api } from "@/lib/api";
import { useInstalledMap } from "@/lib/hooks";
import { ApiError, errorMessage } from "@/lib/http";
import { t } from "@/lib/i18n";
import { qk } from "@/lib/query-keys";
import type { GameDetail } from "@/lib/types";
import { useConsole, useScreenActive } from "../core/context";
import { focusElement } from "../core/focus";
import {
  descriptionParagraphs,
  findCachedSummary,
  gameTabLabel,
  gameTabs,
  offlineGameDetail,
  stepGameTab,
  type GameTabId,
} from "../data/game-view";
import { Button, EmptyState } from "../ui/controls";
import { Focusable, Screen } from "../ui/scope";
import { ControllerSection } from "./game/controller";
import { GameHero } from "./game/hero";
import { InstallSheet } from "./game/install-sheet";
import { GameLayerHost } from "./game/layer";
import { useGameModel } from "./game/model";
import { OptionsSection } from "./game/options";
import { OverviewSection } from "./game/overview";
import { PropertiesSection } from "./game/properties";
import { SavesSection } from "./game/saves";

/* --------------------------------------------------------------------------
   Game.

   A pushed screen in two halves. It opens on the poster: full-bleed key art,
   the title, the state of the game on this device and the one action that
   state allows, already under the ring. Moving down slides the sheet up: five
   sections (LB/RB) that hold everything else the desktop page can do. B goes
   back to wherever the player came from.
   -------------------------------------------------------------------------- */

export function GameScreen({ gameId }: { gameId: number }) {
  const { nav, session } = useConsole();
  const queryClient = useQueryClient();
  const installedMap = useInstalledMap();
  const detail = useQuery({
    queryKey: qk.game.detail(gameId),
    queryFn: () => api.getGame(gameId),
    staleTime: 30_000,
    retry: (failures, error) => !(error instanceof ApiError && error.status === 404) && failures < 1,
  });

  const installed = installedMap.get(gameId);
  // With the server gone an installed game still gets its page, and Play.
  const fallback = useMemo<GameDetail | null>(() => {
    if (detail.data || !detail.isError || !installed) return null;
    const cached = queryClient.getQueriesData({ queryKey: qk.games.root }).map(([, data]) => data);
    return offlineGameDetail(installed, findCachedSummary(cached, gameId));
  }, [detail.data, detail.isError, installed, queryClient, gameId]);

  const game = detail.data ?? fallback;
  if (game) return <GamePage game={game} offline={!session.online || Boolean(fallback)} />;

  if (detail.isPending) return <GameSkeleton />;

  const notFound = detail.error instanceof ApiError && detail.error.status === 404;
  return (
    <Screen id={`game-${gameId}`} aria-label={t("Game")}>
      <EmptyState
        icon={notFound ? <SearchX aria-hidden="true" /> : <WifiOff aria-hidden="true" />}
        title={notFound ? t("Not in the library") : t("This game didn’t load")}
        message={
          notFound
            ? t("That game is no longer indexed. It may have been removed from the games folder.")
            : errorMessage(detail.error)
        }
      >
        {!notFound && (
          <Button variant="primary" size="lg" autoFocus icon={<RotateCw aria-hidden="true" />} onPress={() => void detail.refetch()} data-testid="game-retry">
            {t("Try again")}
          </Button>
        )}
        <Button size="lg" autoFocus={notFound} onPress={nav.back}>
          {t("Back")}
        </Button>
      </EmptyState>
    </Screen>
  );
}

/** The poster's own shape while the details load: nothing jumps when they land. */
function GameSkeleton() {
  return (
    <Screen id="game-loading" aria-label={t("Loading")} confirmLabel={null}>
      <div className="cx-game-frame">
        <div className="cx-game-skeleton" role="status" aria-label={t("Loading")}>
          <span className="cx-game-bone" data-shape="tag" />
          <span className="cx-game-bone" data-shape="title" />
          <span className="cx-game-bone" data-shape="meta" />
          <span className="cx-game-bone" data-shape="button" />
        </div>
      </div>
    </Screen>
  );
}

function tabIcon(id: GameTabId) {
  switch (id) {
    case "overview":
      return <Info aria-hidden="true" />;
    case "saves":
      return <Save aria-hidden="true" />;
    case "options":
      return <SlidersHorizontal aria-hidden="true" />;
    case "controller":
      return <Gamepad2 aria-hidden="true" />;
    case "properties":
      return <HardDrive aria-hidden="true" />;
  }
}

function GamePage({ game, offline }: { game: GameDetail; offline: boolean }) {
  const { setBackdrop } = useConsole();
  const active = useScreenActive();
  const model = useGameModel(game, offline);

  const artUrl = game.backgroundUrl ?? game.coverUrl ?? null;
  useEffect(() => {
    if (active) setBackdrop({ title: game.title, url: artUrl });
  }, [active, game.title, artUrl, setBackdrop]);

  const tabs = useMemo(() => gameTabs(game.kind), [game.kind]);
  const [tab, setTab] = useState<GameTabId>("overview");
  const shown = tabs.includes(tab) ? tab : "overview";
  /** Which half holds the ring: the poster or the sheet. */
  const [zone, setZone] = useState<"hero" | "sheet">("hero");
  const [layerHost, setLayerHost] = useState<HTMLDivElement | null>(null);

  const chips = useRef(new Map<GameTabId, HTMLElement>());
  // The bumpers move the ring to the neighbouring tab; the tab follows focus.
  const stepTab = useCallback(
    (delta: -1 | 1) => {
      focusElement(chips.current.get(stepGameTab(tabs, shown, delta)) ?? null);
    },
    [tabs, shown],
  );

  const paragraphs = useMemo(() => descriptionParagraphs(game.description), [game.description]);

  return (
    <Screen
      id={`game-${game.id}`}
      aria-label={game.title}
      data-testid="game-screen"
      shortcuts={{
        x: { label: game.bookmarked ? t("Remove from favourites") : t("Favourite"), run: model.toggleFavourite },
        lb: { label: t("Sections"), run: () => stepTab(-1) },
        rb: { label: t("Sections"), run: () => stepTab(1) },
      }}
    >
      <GameLayerHost value={layerHost}>
        <div className="cx-game-shade" data-on={zone === "sheet" ? "true" : "false"} aria-hidden="true" />
        <div className="cx-game-frame">
          <div className="cx-game-stage" data-zone={zone}>
            <div className="cx-game-hero" onFocus={() => setZone("hero")}>
              <GameHero model={model} synopsis={paragraphs[0] ?? null} />
            </div>
            <div className="cx-game-sheet" onFocus={() => setZone("sheet")}>
              <div className="cx-game-bar">
                <div className="cx-game-tabs" role="tablist" aria-label={t("Sections")} data-cx-group="">
                  {tabs.map((id) => (
                    <Focusable
                      key={id}
                      ref={(node: HTMLElement | null) => {
                        if (node) chips.current.set(id, node);
                        else chips.current.delete(id);
                      }}
                      className="cx-chip"
                      role="tab"
                      aria-selected={shown === id}
                      data-on={shown === id ? "true" : "false"}
                      data-cx-entry={shown === id ? "" : undefined}
                      data-testid={`game-tab-${id}`}
                      onFocused={() => setTab(id)}
                      onPress={() => setTab(id)}
                    >
                      {tabIcon(id)}
                      {gameTabLabel(id)}
                    </Focusable>
                  ))}
                </div>
                <p className="cx-game-bar-title">{game.title}</p>
              </div>
              <div className="cx-game-panel" role="tabpanel" aria-label={gameTabLabel(shown)}>
                {shown === "overview" && <OverviewSection model={model} paragraphs={paragraphs} />}
                {shown === "saves" && <SavesSection model={model} />}
                {shown === "options" && <OptionsSection model={model} />}
                {shown === "controller" && <ControllerSection model={model} />}
                {shown === "properties" && <PropertiesSection model={model} />}
              </div>
            </div>
          </div>
        </div>
        <div ref={setLayerHost} className="cx-game-layers" />
        {model.installTarget && (
          <InstallSheet model={model} version={model.installTarget} onClose={() => model.setInstallTarget(null)} />
        )}
      </GameLayerHost>
    </Screen>
  );
}

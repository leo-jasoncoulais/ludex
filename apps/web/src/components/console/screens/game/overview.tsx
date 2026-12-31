import { useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDownToLine, BookOpen, Check, CirclePlay, Flag, History, Play } from "lucide-react";
import { ArtPlate, resolveArtCandidates } from "@/components/art/cover";
import { api } from "@/lib/api";
import { downloadGame } from "@/lib/download";
import { formatMinutes, formatRelative, formatSeconds, stateLabel } from "@/lib/format";
import { t, tn } from "@/lib/i18n";
import { installsAvailable } from "@/lib/install";
import { qk } from "@/lib/query-keys";
import type { ProgressState } from "@/lib/types";
import { useConsole } from "../../core/context";
import { isRollback } from "../../data/game-install";
import {
  gameFacts,
  gameMedia,
  isLongDescription,
  stepMedia,
  versionRows,
  type Fact,
  type MediaItem,
  type VersionRow,
} from "../../data/game-view";
import { ChoiceRow, Row } from "../../ui/controls";
import { Focusable, Overlay, Scroller } from "../../ui/scope";
import { GameLayer } from "./layer";
import type { GameModel } from "./model";
import { Block, SectionScroller, useShowMore } from "./parts";
import { ReaderOverlay } from "./reader";

const PROGRESS_STATES: readonly ProgressState[] = ["unplayed", "planToPlay", "playing", "onHold", "completed", "abandoned"];

/** What the game is: the pitch, the pictures, the facts, the builds. */
export function OverviewSection({ model, paragraphs }: { model: GameModel; paragraphs: readonly string[] }) {
  const { game } = model;
  const facts = useMemo(() => gameFacts(game), [game]);
  const media = useMemo(() => gameMedia(game), [game]);
  const [reading, setReading] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);
  const long = isLongDescription(paragraphs);

  return (
    <SectionScroller testId="game-overview">
      <Block title={t("About")} wide>
        <Focusable
          as="div"
          role="button"
          className="cx-game-about"
          aria-label={t("About {title}", { title: game.title })}
          onPress={() => setReading(true)}
          data-testid="game-about"
        >
          <div className="cx-game-about-text">
            {paragraphs.length > 0 ? (
              <p className="cx-game-about-excerpt">{paragraphs.slice(0, 3).join(" ")}</p>
            ) : (
              <p className="cx-game-about-excerpt" data-empty="true">
                {model.offline ? t("The description is on the server, which cannot be reached right now.") : t("This game has no description yet.")}
              </p>
            )}
            <span className="cx-game-about-more">
              <BookOpen aria-hidden="true" />
              {long ? t("Read more") : t("Details")}
            </span>
          </div>
          <FactList facts={facts.slice(0, 6)} />
        </Focusable>
      </Block>

      {media.length > 0 && (
        <section className="cx-game-media" data-cx-snap="" data-testid="game-media">
          <h3 className="cx-section-title">
            {t("Media")}
            <span className="cx-game-count">{media.length}</span>
          </h3>
          <Scroller axis="x" align="start" group contain trackClassName="cx-game-media-track" aria-label={t("Media")}>
            {media.map((item, index) => (
              <Focusable
                key={item.key}
                className="cx-game-shot"
                data-cx-entry={index === 0 ? "" : undefined}
                aria-label={
                  item.kind === "video" ? item.title : t("Screenshot {index} of {total}", { index: item.index + 1, total: game.screenshots.length })
                }
                onPress={() => setViewing(index)}
              >
                <MediaArt item={item} title={game.title} />
                {item.kind === "video" && (
                  <span className="cx-game-shot-badge">
                    <CirclePlay aria-hidden="true" />
                  </span>
                )}
              </Focusable>
            ))}
          </Scroller>
        </section>
      )}

      <ProgressBlock model={model} />
      <VersionsBlock model={model} />

      {reading && (
        <Reader title={game.title} paragraphs={paragraphs} facts={facts} onClose={() => setReading(false)} />
      )}
      {viewing !== null && <MediaViewer title={game.title} media={media} start={viewing} onClose={() => setViewing(null)} />}
    </SectionScroller>
  );
}

function FactList({ facts }: { facts: readonly Fact[] }) {
  return (
    <dl className="cx-game-facts">
      {facts.map((fact) => (
        <div key={fact.id} className="cx-game-fact">
          <dt>{fact.label}</dt>
          <dd>{fact.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function MediaArt({ item, title, fit }: { item: MediaItem; title: string; fit?: "contain" }) {
  const url = item.kind === "video" ? item.poster : item.url;
  const real = resolveArtCandidates(url)[0] ?? null;
  // A real screenshot is shown whole in the viewer; the generated plate of the
  // demo has no edges to protect and always fills.
  if (real && fit === "contain") return <img className="cx-game-viewer-image" src={real} alt="" decoding="async" />;
  return <ArtPlate title={title} artUrl={url} className="cx-game-shot-art" />;
}

/* -------------------------------- progress -------------------------------- */

function ProgressBlock({ model }: { model: GameModel }) {
  const { game, playtime, offline } = model;
  const queryClient = useQueryClient();
  const played = formatSeconds(playtime?.totalSeconds) ?? formatMinutes(game.minutesPlayed);
  const lastPlayed = playtime?.lastPlayedAt ?? game.lastPlayedAt;

  const setProgress = async (state: ProgressState) => {
    try {
      await api.setProgress(game.id, state);
      void queryClient.invalidateQueries({ queryKey: qk.game.detail(game.id) });
      void queryClient.invalidateQueries({ queryKey: qk.games.root });
      void queryClient.invalidateQueries({ queryKey: qk.stats });
    } catch (cause) {
      model.fail(t("Progress not saved"), cause);
    }
  };

  return (
    <Block title={t("Your progress")}>
      <dl className="cx-game-stats">
        <div className="cx-game-stat">
          <dt>{t("Playtime")}</dt>
          <dd>{played ?? t("Never")}</dd>
        </div>
        <div className="cx-game-stat">
          <dt>{t("Last session")}</dt>
          <dd>{lastPlayed ? formatRelative(lastPlayed) : t("Never")}</dd>
        </div>
        {playtime && (
          <div className="cx-game-stat">
            <dt>{t("Sessions")}</dt>
            <dd>{playtime.sessions}</dd>
          </div>
        )}
      </dl>
      <ChoiceRow
        label={t("Status")}
        detail={t("Where you are with this game. It feeds your library filters and statistics.")}
        icon={<Flag aria-hidden="true" />}
        title={t("Mark as")}
        value={game.state}
        options={PROGRESS_STATES.map((state) => ({ value: state, label: stateLabel(state) }))}
        onChange={(state) => void setProgress(state)}
        disabled={offline}
        reason={t("This device is offline. Installed games still play.")}
        data-testid="game-status"
      />
    </Block>
  );
}

/* -------------------------------- versions -------------------------------- */

function VersionsBlock({ model }: { model: GameModel }) {
  const { game, installed, job } = model;
  const { toast } = useConsole();
  const rows = useMemo(() => versionRows(game, installed), [game, installed]);
  const { shown, more } = useShowMore(rows, 5);
  if (rows.length === 0) return null;

  const press = (row: VersionRow) => {
    if (job) {
      toast({ title: t("Not available"), description: t("An install is already running for this game."), tone: "danger" });
      return;
    }
    if (!installsAvailable()) {
      void downloadGame(game.id, row.id).catch((cause: unknown) => model.fail(t("Download did not start"), cause));
      return;
    }
    model.openInstall(row.version);
  };

  return (
    <Block title={t("Versions")} description={tn(rows.length, "1 version on the server.", "{count} versions on the server. A installs the one under the ring.")}>
      {shown.map((row) => {
        const rollback = isRollback(row.version, installed, game.versions);
        return (
          <Row
            key={row.id}
            label={row.label}
            detail={row.detail}
            value={row.marks.join(" · ") || (rollback ? t("Older") : undefined)}
            icon={row.installed ? <Check aria-hidden="true" /> : rollback ? <History aria-hidden="true" /> : <ArrowDownToLine aria-hidden="true" />}
            kind={row.installed ? "info" : "action"}
            disabled={!row.available || row.installed || model.offline}
            reason={
              row.installed
                ? t("This version is installed on this device.")
                : !row.available
                  ? t("No archive is available for this game on the server.")
                  : t("This device is offline. Installed games still play.")
            }
            onPress={() => press(row)}
            data-testid={`game-version-${row.id}`}
          />
        );
      })}
      {more}
    </Block>
  );
}

/* --------------------------------- reader --------------------------------- */

/** The whole description at reading size, with every fact under it. */
function Reader({ title, paragraphs, facts, onClose }: { title: string; paragraphs: readonly string[]; facts: readonly Fact[]; onClose: () => void }) {
  return (
    <ReaderOverlay id="game-reader" title={title} onClose={onClose}>
      {paragraphs.map((paragraph, index) => (
        <p key={index} className="cx-game-reader-text">
          {paragraph}
        </p>
      ))}
      <FactList facts={facts} />
    </ReaderOverlay>
  );
}

/* --------------------------------- viewer --------------------------------- */

/** One picture at a time, full screen. Left and right browse; A plays a video. */
function MediaViewer({ title, media, start, onClose }: { title: string; media: readonly MediaItem[]; start: number; onClose: () => void }) {
  const [index, setIndex] = useState(start);
  const video = useRef<HTMLVideoElement>(null);
  const item = media[Math.min(index, media.length - 1)];
  if (!item) return null;
  const videoUrl = item.kind === "video" ? (resolveArtCandidates(item.url)[0] ?? null) : null;

  const toggle = () => {
    const element = video.current;
    if (!element) {
      setIndex((current) => (current + 1 < media.length ? current + 1 : 0));
      return;
    }
    if (element.paused) void element.play().catch(() => undefined);
    else element.pause();
  };

  return (
    <GameLayer>
      <Overlay
        id="game-viewer"
        variant="full"
        onClose={onClose}
        aria-label={t("Media")}
        panelClassName="cx-game-viewer"
        confirmLabel={videoUrl ? t("Play / Pause") : t("Next")}
        backLabel={t("Close")}
        hints={[{ keys: "dpad", label: t("Browse") }]}
        onMove={(direction) => {
          if (direction === "left") setIndex((current) => stepMedia(current, -1, media.length));
          else if (direction === "right") setIndex((current) => stepMedia(current, 1, media.length));
          return true;
        }}
        data-testid="game-viewer"
      >
        <Focusable as="div" role="button" className="cx-game-viewer-stage" autoFocus aria-label={title} onPress={toggle}>
          {videoUrl ? (
            <video ref={video} key={item.key} className="cx-game-viewer-image" src={videoUrl} autoPlay playsInline />
          ) : (
            <span key={item.key} className="cx-game-viewer-frame">
              <MediaArt item={item} title={title} fit="contain" />
            </span>
          )}
        </Focusable>
        <p className="cx-game-viewer-caption">
          {item.kind === "video" && <Play aria-hidden="true" />}
          <span>{item.kind === "video" ? item.title : title}</span>
          <span className="cx-game-viewer-count" data-testid="game-viewer-count">
            {index + 1} / {media.length}
          </span>
        </p>
      </Overlay>
    </GameLayer>
  );
}

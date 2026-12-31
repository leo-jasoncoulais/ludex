import {
  ArrowDownToLine,
  CircleArrowUp,
  CirclePause,
  CirclePlay,
  CircleX,
  HardDrive,
  ListPlus,
  ListVideo,
  MonitorUp,
  Play,
  Power,
  Star,
  WifiOff,
} from "lucide-react";
import { t } from "@/lib/i18n";
import type { PrimaryIcon, SecondaryActionId } from "../../data/game-actions";
import type { GameTag } from "../../data/game-view";
import { Button, IconButton, MetaLine, Meter, Tag } from "../../ui/controls";
import type { GameModel } from "./model";

function primaryIcon(icon: PrimaryIcon) {
  switch (icon) {
    case "play":
      return <Play aria-hidden="true" />;
    case "resume":
      return <MonitorUp aria-hidden="true" />;
    case "queue":
      return <ListVideo aria-hidden="true" />;
    case "download":
    case "install":
      return <ArrowDownToLine aria-hidden="true" />;
  }
}

function tagIcon(tag: GameTag) {
  switch (tag.id) {
    case "installed":
      return <HardDrive aria-hidden="true" />;
    case "update":
      return <CircleArrowUp aria-hidden="true" />;
    case "favourite":
      return <Star aria-hidden="true" />;
    case "offline":
      return <WifiOff aria-hidden="true" />;
    case "notInstalled":
    case "installing":
      return <ArrowDownToLine aria-hidden="true" />;
    default:
      return undefined;
  }
}

/**
 * The poster half of the page: the title at cinema scale, one line of facts,
 * the state of the game on this device and the one action that state allows.
 */
export function GameHero({ model, synopsis }: { model: GameModel; synopsis: string | null }) {
  const { game, primary, progress, tags, meta } = model;
  return (
    <div className="cx-game-hero-copy" data-testid="game-hero">
      <div className="cx-game-tags">
        {tags.map((tag) => (
          <Tag key={tag.id} tone={tag.tone} icon={tagIcon(tag)}>
            {tag.label}
          </Tag>
        ))}
      </div>
      <h1 className="cx-game-title" data-long={game.title.length > 24 ? "true" : undefined} data-testid="game-title">
        {game.title}
      </h1>
      <MetaLine items={meta} />
      {synopsis && !progress && <p className="cx-game-synopsis">{synopsis}</p>}
      {progress && (
        <div className="cx-game-progress" data-testid="game-progress">
          <p className="cx-game-progress-line">
            <span className="cx-game-progress-phase">{progress.phase}</span>
            {progress.facts.map((fact) => (
              <span key={fact}>{fact}</span>
            ))}
          </p>
          <Meter value={progress.value} tone={progress.tone} />
        </div>
      )}
      <div className="cx-game-actions">
        <Button
          variant={primary.variant}
          size="lg"
          autoFocus
          icon={primaryIcon(primary.icon)}
          detail={primary.detail ?? undefined}
          disabled={primary.disabled || model.busy.resume}
          reason={primary.reason ?? undefined}
          onPress={model.runPrimary}
          data-testid="game-primary"
        >
          {primary.label}
        </Button>
        {model.secondary.map((id) => (
          <SecondaryAction key={id} id={id} model={model} />
        ))}
      </div>
    </div>
  );
}

function SecondaryAction({ id, model }: { id: SecondaryActionId; model: GameModel }) {
  const { game, update, offline } = model;
  switch (id) {
    case "close":
      return (
        <Button variant="danger" icon={<Power aria-hidden="true" />} disabled={model.busy.close} onPress={() => void model.closeGame()}>
          {t("Close game")}
        </Button>
      );
    case "update":
      return (
        <Button
          icon={<CircleArrowUp aria-hidden="true" />}
          disabled={model.busy.update || offline}
          reason={offline ? t("This device is offline. Installed games still play.") : undefined}
          onPress={model.runUpdate}
        >
          {update?.latestVersionLabel ? t("Update to v{version}", { version: update.latestVersionLabel }) : t("Update")}
        </Button>
      );
    case "pauseInstall":
      return (
        <Button icon={<CirclePause aria-hidden="true" />} onPress={model.pauseInstall}>
          {t("Pause")}
        </Button>
      );
    case "resumeInstall":
      return (
        <Button icon={<CirclePlay aria-hidden="true" />} onPress={model.resumeInstall}>
          {t("Resume")}
        </Button>
      );
    case "cancelInstall":
      return (
        <Button variant="ghost" icon={<CircleX aria-hidden="true" />} onPress={() => void model.cancelInstall()}>
          {t("Cancel")}
        </Button>
      );
    case "favourite":
      return (
        <IconButton
          label={game.bookmarked ? t("Remove from favourites") : t("Add to favourites")}
          icon={<Star aria-hidden="true" />}
          active={game.bookmarked}
          onPress={model.toggleFavourite}
        />
      );
    case "collection":
      return (
        <IconButton
          label={t("Add to collection")}
          icon={<ListPlus aria-hidden="true" />}
          disabled={offline}
          reason={offline ? t("This device is offline. Installed games still play.") : undefined}
          onPress={() => void model.addToCollection()}
        />
      );
  }
}

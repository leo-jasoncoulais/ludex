import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownToLine, FolderDown, HardDrive, History, Layers, Route } from "lucide-react";
import { formatBytes } from "@/lib/format";
import { versionLabel } from "@/lib/game-versions";
import { errorMessage } from "@/lib/http";
import { t } from "@/lib/i18n";
import { installBridge } from "@/lib/install";
import { peakEstimateLabel } from "@/lib/install-phase";
import type { InstallTransportChoice } from "@/lib/install-transport";
import { isNative, native } from "@/lib/native";
import { qk } from "@/lib/query-keys";
import type { GameVersion, LocationStatus } from "@/lib/types";
import { useDownloadsActions } from "@/state/downloads";
import { useConsole } from "../../core/context";
import {
  installLocations,
  installRequest,
  installableVersions,
  isRollback,
  locationDetail,
  locationFree,
  spacePlan,
  spaceShare,
  transportLabel,
  transportPlan,
} from "../../data/game-install";
import { Button, ChoiceRow, Meter, Row } from "../../ui/controls";
import { Overlay, Scroller } from "../../ui/scope";
import { GameLayer } from "./layer";
import type { GameModel } from "./model";

/**
 * Install, without a keyboard: which version, where it goes, how it arrives,
 * what it costs in disk space, then one button. The rules are the desktop
 * dialog's (`data/game-install.ts`); only the controls differ.
 */
export function InstallSheet({ model, version: initial, onClose }: { model: GameModel; version: GameVersion; onClose: () => void }) {
  const { game, installed } = model;
  const { toast } = useConsole();
  const downloads = useDownloadsActions();
  const desktop = isNative();

  const versions = useMemo(() => {
    const list = installableVersions(game);
    return list.some((entry) => entry.id === initial.id) ? list : [initial, ...list];
  }, [game, initial]);
  const [versionId, setVersionId] = useState(initial.id);
  const version = versions.find((entry) => entry.id === versionId) ?? initial;

  const { data: settings } = useQuery({ queryKey: qk.desktopSettings, queryFn: () => installBridge.settings(), staleTime: 30_000 });
  const { data: locations } = useQuery<LocationStatus[]>({
    queryKey: qk.desktopLocations,
    queryFn: () => native.listLocations(),
    enabled: desktop,
    staleTime: 20_000,
  });
  const { data: detected } = useQuery({
    queryKey: qk.desktopStorageSuggestions,
    queryFn: () => native.suggestStorageLocations(),
    enabled: desktop,
    staleTime: 60_000,
  });

  const places = useMemo(() => installLocations(locations, detected), [locations, detected]);
  const [installChoice, setInstallChoice] = useState<string | null>(null);
  const [downloadId, setDownloadId] = useState("");
  const [transport, setTransport] = useState<InstallTransportChoice>("automatic");
  const [starting, setStarting] = useState(false);

  const installId = installChoice ?? places.defaultInstallId;
  const install = places.install.find((location) => location.id === installId) ?? null;
  const download = places.download.find((location) => location.id === downloadId) ?? null;

  const route = transportPlan(version, transport, settings);
  const space = spacePlan({
    version,
    install,
    download,
    transport: route.transport,
    stagingOnInstall: settings?.downloadStaging === "installVolume",
  });
  const share = spaceShare(space);
  const rollback = isRollback(version, installed, game.versions);

  const start = async () => {
    setStarting(true);
    try {
      await downloads.startInstall(
        installRequest({
          game,
          version,
          installLocationId: installId,
          suggestedPath: install?.path ?? null,
          downloadLocationId: downloadId,
          choice: route.choice,
        }),
      );
      onClose();
    } catch (cause) {
      toast({ title: t("The install did not start"), description: errorMessage(cause), tone: "danger" });
    } finally {
      setStarting(false);
    }
  };

  const blocked = space.blockedReason ?? (model.offline ? t("This device is offline. Installed games still play.") : null);

  return (
    <GameLayer>
      <Overlay
        id="game-install"
        variant="sheet"
        onClose={onClose}
        title={rollback ? t("Roll back {title}?", { title: game.title }) : t("Install {title}", { title: game.title })}
        panelClassName="cx-game-install"
        data-testid="game-install-sheet"
      >
        <Scroller axis="y" className="cx-column cx-game-install-list">
          {rollback && (
            <p className="cx-game-note" data-tone="warn">
              <History aria-hidden="true" />
              {t("This replaces the installed version with an older one. Saves made on the newer version may not load.")}
            </p>
          )}
          <ChoiceRow
            label={t("Game version")}
            icon={<Layers aria-hidden="true" />}
            value={version.id}
            options={versions.map((entry) => ({
              value: entry.id,
              label: versionLabel(entry),
              detail: [formatBytes(entry.size), installed?.versionId === entry.id ? t("Installed") : null].filter(Boolean).join(" · "),
            }))}
            onChange={setVersionId}
            data-testid="install-version"
          />
          {places.install.length > 0 ? (
            <ChoiceRow
              label={t("Install location")}
              detail={install ? locationDetail(install) : undefined}
              icon={<HardDrive aria-hidden="true" />}
              value={installId}
              options={places.install.map((location) => ({
                value: location.id,
                label: location.default ? t("{label} (default)", { label: location.label }) : location.label,
                detail: `${location.path} · ${locationFree(location)}`,
                disabled: !location.writable,
                reason: t("The install location is not writable."),
              }))}
              onChange={setInstallChoice}
              data-testid="install-location"
            />
          ) : (
            <Row
              kind="info"
              label={t("Install location")}
              icon={<HardDrive aria-hidden="true" />}
              detail={desktop ? (settings?.installDir ?? undefined) : t("The demo installs into its own in-browser library.")}
              value={t("Default")}
              data-testid="install-location"
            />
          )}
          {places.download.length > 0 && (
            <ChoiceRow
              label={t("Download location")}
              detail={download ? locationDetail(download) : t("The archive is staged next to the install.")}
              icon={<FolderDown aria-hidden="true" />}
              value={downloadId}
              options={[
                { value: "", label: t("Same as install") },
                ...places.download.map((location) => ({
                  value: location.id,
                  label: location.label,
                  detail: `${location.path} · ${locationFree(location)}`,
                })),
              ]}
              onChange={setDownloadId}
            />
          )}
          <ChoiceRow
            label={t("How it arrives")}
            detail={
              route.transport === "automatic" || route.transport === "unknown"
                ? t("The fastest path this version and this server allow.")
                : t("Now: {transport}", { transport: transportLabel(route.transport) })
            }
            icon={<Route aria-hidden="true" />}
            value={route.choice}
            options={[
              { value: "automatic" as const, label: t("Automatic"), detail: t("The fastest path this version and this server allow.") },
              {
                value: "stream" as const,
                label: t("Stream"),
                detail: route.streamReason ?? t("Files are written as they arrive; no archive is kept."),
                disabled: !route.streamAvailable,
                reason: route.streamReason ?? undefined,
              },
              { value: "archive" as const, label: t("Download archive"), detail: t("The whole archive is downloaded, verified, then extracted.") },
            ]}
            onChange={setTransport}
          />

          <div className="cx-game-space" data-testid="install-space">
            <dl className="cx-game-space-facts">
              <div>
                <dt>{t("Archive")}</dt>
                <dd>{formatBytes(version.size)}</dd>
              </div>
              <div>
                <dt>{t("Peak disk use")}</dt>
                <dd>{formatBytes(space.requiredBytes)}</dd>
              </div>
              <div>
                <dt>{t("Free space")}</dt>
                <dd>{space.freeBytes !== null ? formatBytes(space.freeBytes) : "—"}</dd>
              </div>
            </dl>
            {share !== null && <Meter value={share} tone={space.blockedReason ? "danger" : share > 0.85 ? "danger" : "signal"} />}
            <p className="cx-game-space-note" data-tone={space.blockedReason ? "danger" : undefined}>
              {space.blockedReason ?? peakEstimateLabel(space.estimate, space.archiveOnInstallVolume)}
            </p>
          </div>

          <div className="cx-game-install-actions">
            <Button
              variant="primary"
              size="lg"
              autoFocus
              icon={<ArrowDownToLine aria-hidden="true" />}
              detail={`${versionLabel(version)} · ${formatBytes(version.size)}`}
              disabled={starting || Boolean(blocked)}
              reason={blocked ?? undefined}
              onPress={() => void start()}
              data-testid="install-confirm"
            >
              {rollback ? t("Roll back and install") : t("Install")}
            </Button>
            <Button size="lg" variant="ghost" onPress={onClose}>
              {t("Cancel")}
            </Button>
          </div>
        </Scroller>
      </Overlay>
    </GameLayer>
  );
}

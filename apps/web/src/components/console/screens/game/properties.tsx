import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownToLine, FileSearch, FileText, FolderOpen, ListPlus, RefreshCw, ScrollText, ShieldCheck, Trash2, Unlink, Wrench } from "lucide-react";
import { api } from "@/lib/api";
import { formatBytes, formatDate, formatRelative } from "@/lib/format";
import { t, tn } from "@/lib/i18n";
import { installBridge, installsAvailable } from "@/lib/install";
import { native } from "@/lib/native";
import { qk } from "@/lib/query-keys";
import type { LaunchLogEntry } from "@/lib/types";
import { useConsole } from "../../core/context";
import { removalPlan, repairSummary, verifySummary } from "../../data/game-actions";
import { installFacts } from "../../data/game-view";
import { Row, Spinner } from "../../ui/controls";
import { desktopOnlyReason, type GameModel } from "./model";
import { DiagnosticsRow } from "./options";
import { Block, Note, SectionScroller } from "./parts";
import { ReaderOverlay } from "./reader";

const LOG_LINES = 160;

/**
 * The install on this device: where it is, what it weighs, and the upkeep the
 * desktop offers for it (open, verify, repair, logs, remove).
 */
export function PropertiesSection({ model }: { model: GameModel }) {
  const { game, gameId, installed, desktop, offline, isEditor } = model;
  const { toast, confirm } = useConsole();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [log, setLog] = useState<{ entry: LaunchLogEntry; text: string } | null>(null);

  const logs = useQuery({
    queryKey: qk.launchLogs.forGame(gameId),
    queryFn: () => native.launchLogs(gameId),
    enabled: desktop && Boolean(installed),
    staleTime: 10_000,
    retry: false,
  });

  const nativeReason = desktop ? undefined : desktopOnlyReason();
  const offlineReason = t("This device is offline. Installed games still play.");
  const waiting = busy !== null;
  const removal = installed ? removalPlan(installed, game.title) : null;
  // The demo build verifies against its in-browser installs; a real browser cannot.
  const canCheck = installsAvailable();

  const openFolder = async () => {
    if (!installed) return;
    try {
      await native.openPath(installed.installPath);
    } catch (cause) {
      model.fail(t("Could not open the folder"), cause);
    }
  };

  const repair = async () => {
    setBusy("repair");
    try {
      const report = await installBridge.repairInstall(gameId);
      void queryClient.invalidateQueries({ queryKey: qk.installed });
      void queryClient.invalidateQueries({ queryKey: qk.gameExecutables.root });
      const summary = repairSummary(report);
      toast({ title: summary.title, description: summary.description, tone: summary.tone });
    } catch (cause) {
      model.fail(t("Could not repair the files"), cause);
    } finally {
      setBusy(null);
    }
  };

  const verify = async () => {
    setBusy("verify");
    let repairable = false;
    try {
      const report = await installBridge.verifyInstall(gameId);
      const summary = verifySummary(report);
      repairable = summary.repairable;
      toast({ title: summary.title, description: summary.description, tone: summary.tone });
    } catch (cause) {
      model.fail(t("Could not verify the files"), cause);
    } finally {
      setBusy(null);
    }
    if (!repairable) return;
    const ok = await confirm({
      title: t("Repair {title}?", { title: game.title }),
      message: t("Only the missing and damaged files are downloaded again from the server archive."),
      confirmLabel: t("Repair"),
    });
    if (ok) await repair();
  };

  const openLog = async (entry: LaunchLogEntry) => {
    setBusy(`log-${entry.path}`);
    try {
      const text = await native.launchLogTail(entry.path, LOG_LINES);
      setLog({ entry, text });
    } catch (cause) {
      model.fail(t("Could not read the launch log"), cause);
    } finally {
      setBusy(null);
    }
  };

  const openLogFolder = async () => {
    try {
      await native.openLaunchLogFolder(gameId);
    } catch (cause) {
      model.fail(t("Could not open the launch log folder"), cause);
    }
  };

  const refreshMetadata = async () => {
    setBusy("metadata");
    try {
      await api.refreshMetadata(game.id);
      toast({ title: t("Metadata queued"), description: t("The server will fetch a fresh copy in the background."), tone: "success" });
    } catch (cause) {
      model.fail(t("Could not queue metadata"), cause);
    } finally {
      setBusy(null);
    }
  };

  const newest = logs.data?.[0] ?? null;

  return (
    <SectionScroller testId="game-properties">
      {installed ? (
        <Block title={t("On this device")}>
          <dl className="cx-game-facts" data-layout="grid" data-testid="game-install-facts">
            {installFacts(installed).map((fact) => (
              <div key={fact.id} className="cx-game-fact" data-wide={fact.id === "path" ? "true" : undefined}>
                <dt>{fact.label}</dt>
                <dd>{fact.value}</dd>
              </div>
            ))}
          </dl>
          <Row
            label={t("Open install folder")}
            detail={t("Shows the game's files in the file manager of this device.")}
            icon={<FolderOpen aria-hidden="true" />}
            disabled={!desktop}
            reason={nativeReason}
            onPress={() => void openFolder()}
            data-testid="game-open-folder"
          />
          <Row
            label={t("Verify files")}
            detail={t("Reads every installed file and reports missing, damaged or extra ones.")}
            icon={busy === "verify" ? <Spinner /> : <ShieldCheck aria-hidden="true" />}
            disabled={!canCheck || waiting}
            reason={canCheck ? undefined : desktopOnlyReason()}
            onPress={() => void verify()}
            data-testid="game-verify"
          />
          <Row
            label={t("Repair")}
            detail={t("Restores only the damaged files from the server archive.")}
            icon={busy === "repair" ? <Spinner /> : <Wrench aria-hidden="true" />}
            disabled={!canCheck || waiting || offline}
            reason={!canCheck ? desktopOnlyReason() : offline ? offlineReason : undefined}
            onPress={() => void repair()}
            data-testid="game-repair"
          />
        </Block>
      ) : (
        <Block title={t("On this device")}>
          <Note icon={<ArrowDownToLine aria-hidden="true" />}>
            {t("{title} is not installed on this device. {size} on the server, {versions}.", {
              title: game.title,
              size: formatBytes(game.totalSize),
              versions: tn(game.versionCount, "1 version", "{count} versions"),
            })}
          </Note>
          <Row
            label={model.primary.label}
            detail={model.primary.detail ?? undefined}
            icon={<ArrowDownToLine aria-hidden="true" />}
            kind="nav"
            disabled={model.primary.disabled}
            reason={model.primary.reason ?? undefined}
            onPress={model.runPrimary}
            data-testid="game-properties-install"
          />
        </Block>
      )}

      <Block title={t("Launch log")} description={t("What the game and its compatibility layer printed the last times it started.")}>
        <Row
          label={t("Last launch")}
          detail={newest ? `${newest.name} · ${formatBytes(newest.size)}` : desktop && installed ? t("No launch log for this game yet.") : undefined}
          icon={busy?.startsWith("log-") ? <Spinner /> : <ScrollText aria-hidden="true" />}
          value={newest ? formatRelative(newest.modified) : undefined}
          kind="nav"
          disabled={!newest || waiting}
          reason={nativeReason ?? (installed ? t("No launch log for this game yet.") : t("Install the game on this device first."))}
          onPress={() => newest && void openLog(newest)}
          data-testid="game-log"
        />
        {(logs.data ?? []).slice(1, 4).map((entry) => (
          <Row
            key={entry.path}
            label={formatDate(entry.modified)}
            detail={`${entry.name} · ${formatBytes(entry.size)}`}
            icon={<FileText aria-hidden="true" />}
            value={formatRelative(entry.modified)}
            kind="nav"
            disabled={waiting}
            onPress={() => void openLog(entry)}
          />
        ))}
        <Row
          label={t("Open log folder")}
          icon={<FileSearch aria-hidden="true" />}
          disabled={!desktop || !installed}
          reason={nativeReason ?? t("Install the game on this device first.")}
          onPress={() => void openLogFolder()}
        />
        <DiagnosticsRow model={model} />
      </Block>

      <Block title={t("Library")}>
        <Row
          label={t("Add to collection")}
          icon={<ListPlus aria-hidden="true" />}
          kind="nav"
          disabled={offline}
          reason={offlineReason}
          onPress={() => void model.addToCollection()}
        />
        {isEditor && (
          <Row
            label={t("Refresh metadata")}
            detail={t("Asks the server to fetch the description, artwork and release details again.")}
            icon={busy === "metadata" ? <Spinner /> : <RefreshCw aria-hidden="true" />}
            disabled={offline || waiting}
            reason={offlineReason}
            onPress={() => void refreshMetadata()}
          />
        )}
      </Block>

      {installed && removal && (
        <Block title={t("Remove")}>
          <Row
            tone="danger"
            label={removal.label}
            detail={removal.message}
            icon={removal.kind === "uninstall" ? <Trash2 aria-hidden="true" /> : <Unlink aria-hidden="true" />}
            disabled={!desktop || model.running || Boolean(model.job)}
            reason={
              !desktop
                ? desktopOnlyReason()
                : model.running
                  ? t("Close the game before removing it.")
                  : t("An install is already running for this game.")
            }
            onPress={() => void model.removeInstall()}
            data-testid="game-uninstall"
          />
          {removal.canDeleteFiles && (
            <Row
              tone="danger"
              label={t("Uninstall and delete files…")}
              detail={t("Deletes the linked folder from this disk after you type its name.")}
              icon={<Trash2 aria-hidden="true" />}
              disabled={!desktop || model.running}
              reason={nativeReason ?? t("Close the game before removing it.")}
              onPress={() => void model.deleteAdoptedFiles()}
            />
          )}
        </Block>
      )}

      {log && (
        <ReaderOverlay id="game-log-reader" title={formatDate(log.entry.modified)} onClose={() => setLog(null)} startAtEnd>
          <pre className="cx-game-log">{log.text || t("No launch log for this game yet.")}</pre>
        </ReaderOverlay>
      )}
    </SectionScroller>
  );
}

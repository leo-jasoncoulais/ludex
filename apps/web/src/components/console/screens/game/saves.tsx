import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, CloudDownload, CloudUpload, GitCompareArrows, History, RefreshCw, Save, ShieldCheck, TriangleAlert } from "lucide-react";
import { api, USING_MOCKS } from "@/lib/api";
import { cloudSaves, shortDeviceId } from "@/lib/cloud-saves";
import { formatBytes, formatDate, formatRelative } from "@/lib/format";
import { t, tn } from "@/lib/i18n";
import { saveHistory } from "@/lib/my-saves";
import { qk } from "@/lib/query-keys";
import type { SaveConflictPolicy, SaveRestorePoint, SaveSnapshot } from "@/lib/types";
import { useConsole } from "../../core/context";
import { cloudSummary, restorePointSource, snapshotDetail } from "../../data/game-saves";
import { ChoiceRow, Row, Spinner, ToggleRow } from "../../ui/controls";
import { desktopOnlyReason, type GameModel } from "./model";
import { Block, Note, SectionScroller, useShowMore } from "./parts";

/**
 * Saves: the automatic backup of this device, the restore points it keeps, and
 * the snapshots on the account. Everything that reads or writes save files on
 * disk needs the desktop app; in a browser those rows stay and say so.
 */
export function SavesSection({ model }: { model: GameModel }) {
  const { gameId, game, desktop, offline } = model;
  const { toast, confirm, choose } = useConsole();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);

  const status = useQuery({
    queryKey: qk.cloudSaveStatus.forGame(gameId),
    queryFn: () => cloudSaves.status(gameId),
    enabled: desktop,
    staleTime: 15_000,
    retry: false,
  });
  const points = useQuery({
    queryKey: qk.saveRestorePoints.forGame(gameId),
    queryFn: () => saveHistory.list(gameId),
    enabled: desktop,
    staleTime: 15_000,
    retry: false,
  });
  const snapshots = useQuery({
    queryKey: qk.saves.forGame(gameId),
    queryFn: () => api.listSaves(gameId),
    enabled: !offline,
    staleTime: 15_000,
  });

  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: qk.saveRestorePoints.forGame(gameId) }),
      queryClient.invalidateQueries({ queryKey: qk.cloudSaveStatus.forGame(gameId) }),
      queryClient.invalidateQueries({ queryKey: qk.saves.forGame(gameId) }),
    ]);

  /** One action at a time; the row that runs shows it, the others wait. */
  const run = async (key: string, failure: string, work: () => Promise<void>) => {
    if (busy) return;
    setBusy(key);
    try {
      await work();
    } catch (cause) {
      model.fail(failure, cause);
    } finally {
      setBusy(null);
    }
  };

  const cloud = status.data ?? null;
  const nativeReason = desktop ? undefined : desktopOnlyReason();
  const waiting = busy !== null;

  const setSync = (enabled: boolean) =>
    run("sync-toggle", t("Could not change automatic backup"), async () => {
      await cloudSaves.setSync(gameId, enabled);
      await queryClient.invalidateQueries({ queryKey: qk.cloudSaveStatus.forGame(gameId) });
      await queryClient.invalidateQueries({ queryKey: qk.desktopSettings });
      toast({ title: enabled ? t("Automatic backup is on") : t("Automatic backup is off"), description: game.title, tone: "success" });
    });

  const syncNow = () =>
    run("sync", t("Could not sync the save"), async () => {
      const next = await cloudSaves.syncNow(gameId);
      queryClient.setQueryData(qk.cloudSaveStatus.forGame(gameId), next);
      await queryClient.invalidateQueries({ queryKey: qk.saves.forGame(gameId) });
      toast({
        title: next.conflict ? t("Conflict") : t("Save synced"),
        description: next.message ?? cloudSummary(next),
        tone: next.conflict ? "danger" : "success",
      });
    });

  const restoreRemote = async () => {
    const ok = await confirm({
      danger: true,
      title: t("Restore the server snapshot?"),
      message: t("The save files on this device are replaced by the newest snapshot on the server. Ludex keeps a local backup of what it replaces."),
      confirmLabel: t("Restore"),
    });
    if (!ok) return;
    await run("restore", t("Could not restore the snapshot"), async () => {
      const outcome = await cloudSaves.restore(gameId, "remote");
      await invalidate();
      toast({
        title: outcome.restored ? t("Server snapshot restored") : t("Nothing restored"),
        description: outcome.backupPath ? `${outcome.message} ${outcome.backupPath}` : outcome.message,
        tone: outcome.restored ? "success" : "default",
      });
    });
  };

  const resolveConflict = async () => {
    const pick = await choose<"keep_local" | "remote">({
      title: t("Two versions of this save"),
      message: t("The save changed on this device and on the server since the last sync. Choose the one to keep."),
      options: [
        {
          value: "keep_local",
          label: t("Keep this device's save"),
          detail: cloud?.conflict?.localNewestMtime ? t("Changed {when}", { when: formatRelative(cloud.conflict.localNewestMtime) }) : undefined,
        },
        {
          value: "remote",
          label: t("Use the server's save"),
          detail: cloud?.conflict
            ? t("Uploaded {when} from {device}", {
                when: formatRelative(cloud.conflict.remoteCreatedAt),
                device: shortDeviceId(cloud.conflict.remoteDeviceId),
              })
            : undefined,
        },
      ],
    });
    if (pick === "remote") return restoreRemote();
    if (pick !== "keep_local") return;
    await run("conflict", t("Could not keep the local saves"), async () => {
      const outcome = await cloudSaves.resolveConflict(gameId, "keep_local");
      await invalidate();
      toast({ title: t("Local saves kept"), description: outcome.message, tone: "success" });
    });
  };

  const setPolicy = (policy: SaveConflictPolicy) =>
    run("policy", t("Could not change the save policy"), async () => {
      await cloudSaves.setPolicy(gameId, policy, policy === "prefer_device" ? (cloud?.deviceId ?? null) : null);
      await queryClient.invalidateQueries({ queryKey: qk.cloudSaveStatus.forGame(gameId) });
      toast({ title: policy === "prefer_device" ? t("This device now wins conflicts") : t("Ludex will ask on conflicts") });
    });

  const createPoint = () =>
    run("capture", t("Could not create a restore point"), async () => {
      const point = await saveHistory.capture(gameId);
      await invalidate();
      toast(
        point
          ? { title: t("Restore point created"), description: formatDate(point.createdAt), tone: "success" }
          : { title: t("The save already matches the newest restore point.") },
      );
    });

  const restorePoint = async (point: SaveRestorePoint) => {
    const ok = await confirm({
      danger: true,
      title: t("Restore this save?"),
      message: t("The save files of {title} go back to {when}. The current files are kept as a new restore point first.", {
        title: game.title,
        when: formatDate(point.createdAt),
      }),
      confirmLabel: t("Restore"),
    });
    if (!ok) return;
    await run(`point-${point.id}`, t("Could not restore the save"), async () => {
      const outcome = await saveHistory.restore(gameId, point.id);
      await invalidate();
      toast({ title: t("Save restored"), description: outcome.message, tone: "success" });
    });
  };

  const openSnapshot = async (snapshot: SaveSnapshot) => {
    const pick = await choose<"download" | "delete">({
      title: snapshot.label || snapshot.fileName,
      message: snapshotDetail(snapshot),
      options: [
        { value: "download", label: t("Download"), detail: t("Saves the archive to this device's download folder.") },
        { value: "delete", label: t("Delete"), detail: t("Removes this snapshot from your account.") },
      ],
    });
    if (pick === "download") {
      await run(`snapshot-${snapshot.id}`, t("Download did not start"), async () => {
        await api.downloadSave(snapshot.id);
        toast(
          USING_MOCKS
            ? { title: t("Demo build"), description: t("The archive is a placeholder; a real server streams the .zip.") }
            : { title: t("Save downloaded"), description: snapshot.fileName },
        );
      });
      return;
    }
    if (pick !== "delete") return;
    const ok = await confirm({
      danger: true,
      title: t("Delete this save?"),
      message: t("{label} is removed from your account. This cannot be undone.", { label: snapshot.label || snapshot.fileName }),
      confirmLabel: t("Delete"),
    });
    if (!ok) return;
    await run(`snapshot-${snapshot.id}`, t("Could not delete the save"), async () => {
      await api.deleteSave(snapshot.id);
      await queryClient.invalidateQueries({ queryKey: qk.saves.forGame(gameId) });
      toast({ title: t("Save deleted"), description: t("{label} is no longer on your account.", { label: snapshot.label || snapshot.fileName }), tone: "success" });
    });
  };

  const pointList = useShowMore(points.data?.points ?? [], 5);
  const snapshotList = useShowMore(snapshots.data ?? [], 6);

  return (
    <SectionScroller testId="game-saves">
      <Block
        title={t("Cloud saves")}
        description={
          desktop
            ? cloud
              ? cloudSummary(cloud)
              : status.isError
                ? t("Ludex could not read the save status of this game.")
                : t("Checking the saves of this game…")
            : t("Automatic backup reads and writes save files on this machine, so it needs the Ludex desktop app. Your account snapshots are listed below.")
        }
      >
        {cloud?.conflict && (
          <Row
            tone="danger"
            label={t("Conflict")}
            detail={t("The save changed on this device and on the server. A chooses which one to keep.")}
            icon={<GitCompareArrows aria-hidden="true" />}
            kind="nav"
            disabled={waiting}
            onPress={() => void resolveConflict()}
          />
        )}
        <ToggleRow
          label={t("Automatic backup")}
          detail={t("Uploads the save after each session and restores it on your other devices.")}
          icon={<ShieldCheck aria-hidden="true" />}
          checked={cloud?.toggle.enabled ?? false}
          onChange={(next) => void setSync(next)}
          disabled={!desktop || !cloud || waiting}
          reason={nativeReason ?? t("Checking the saves of this game…")}
          data-testid="saves-auto"
        />
        <Row
          label={t("Sync now")}
          detail={cloud?.lastUploadAt ? t("Last upload {when}", { when: formatRelative(cloud.lastUploadAt) }) : t("Nothing uploaded from this device yet.")}
          icon={busy === "sync" ? <Spinner /> : <CloudUpload aria-hidden="true" />}
          disabled={!desktop || !cloud || waiting}
          reason={nativeReason ?? t("Checking the saves of this game…")}
          onPress={() => void syncNow()}
          data-testid="saves-sync"
        />
        <Row
          label={t("Restore latest")}
          detail={
            cloud?.latest
              ? `${formatDate(cloud.latest.createdAt)} · ${formatBytes(cloud.latest.size)} · ${shortDeviceId(cloud.latest.deviceId)}`
              : t("No snapshot on the server yet.")
          }
          icon={busy === "restore" ? <Spinner /> : <CloudDownload aria-hidden="true" />}
          disabled={!desktop || !cloud?.latest || waiting}
          reason={nativeReason ?? t("No snapshot on the server yet.")}
          onPress={() => void restoreRemote()}
        />
        {desktop && cloud && (
          <ChoiceRow
            label={t("When saves conflict")}
            icon={<TriangleAlert aria-hidden="true" />}
            value={cloud.policy.policy}
            options={[
              { value: "ask" as const, label: t("Ask me"), detail: t("Ludex stops and shows both versions.") },
              { value: "prefer_device" as const, label: t("This device wins"), detail: t("The save on this device is uploaded over the server's.") },
            ]}
            onChange={(policy) => void setPolicy(policy)}
            disabled={waiting}
          />
        )}
      </Block>

      <Block
        title={t("Restore points")}
        description={
          points.data
            ? tn(points.data.points.length, "1 restore point on this device, {size}.", "{count} restore points on this device, {size}.", {
                size: formatBytes(points.data.totalBytes),
              })
            : t("A copy of the save files, kept on this device after each session.")
        }
      >
        <Row
          label={t("Create restore point")}
          detail={t("Copies the save files as they are right now.")}
          icon={busy === "capture" ? <Spinner /> : <Save aria-hidden="true" />}
          disabled={!desktop || waiting}
          reason={nativeReason}
          onPress={() => void createPoint()}
          data-testid="saves-capture"
        />
        {pointList.shown.map((point) => (
          <Row
            key={point.id}
            label={point.label || formatDate(point.createdAt)}
            detail={`${formatDate(point.createdAt)} · ${formatBytes(point.sizeBytes)} · ${restorePointSource(point.source)}`}
            value={formatRelative(point.createdAt)}
            icon={busy === `point-${point.id}` ? <Spinner /> : <History aria-hidden="true" />}
            kind="nav"
            disabled={waiting}
            onPress={() => void restorePoint(point)}
          />
        ))}
        {pointList.more}
      </Block>

      <Block
        title={t("My saves")}
        description={
          offline
            ? t("The snapshots are on the server, which cannot be reached right now.")
            : t("Snapshots stored on your account. Select one to download or delete it.")
        }
      >
        {snapshots.isPending && !offline && <Note icon={<Spinner />}>{t("Loading")}</Note>}
        {snapshots.isError && (
          <Row
            label={t("The saves did not load")}
            detail={t("A tries again.")}
            icon={<RefreshCw aria-hidden="true" />}
            onPress={() => void snapshots.refetch()}
          />
        )}
        {snapshots.data?.length === 0 && (
          <Note icon={<Archive aria-hidden="true" />}>
            {desktop
              ? t("No snapshot yet. Play a session with automatic backup on, or press Sync now.")
              : t("No snapshot yet. The desktop app uploads one after each session.")}
          </Note>
        )}
        {snapshotList.shown.map((snapshot) => (
          <Row
            key={snapshot.id}
            label={snapshot.label || snapshot.fileName}
            detail={snapshotDetail(snapshot)}
            value={formatRelative(snapshot.createdAt)}
            icon={busy === `snapshot-${snapshot.id}` ? <Spinner /> : <Archive aria-hidden="true" />}
            kind="nav"
            disabled={waiting}
            onPress={() => void openSnapshot(snapshot)}
            data-testid={`save-${snapshot.id}`}
          />
        ))}
        {snapshotList.more}
      </Block>
    </SectionScroller>
  );
}

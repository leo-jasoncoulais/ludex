import { useCallback, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { downloadGame } from "@/lib/download";
import { formatBytes, installPhaseLabel } from "@/lib/format";
import { sessionForGame } from "@/lib/game-session";
import {
  useForceCloseGame,
  useGamePlaytime,
  useGameSession,
  useInstalledMap,
  useResumeGame,
  useUpdateGame,
  useUpdateMap,
} from "@/lib/hooks";
import { errorMessage } from "@/lib/http";
import { t, tn } from "@/lib/i18n";
import { installsAvailable } from "@/lib/install";
import { isNative, native } from "@/lib/native";
import { qk } from "@/lib/query-keys";
import type { GameDetail, GameVersion } from "@/lib/types";
import { useInstallAction } from "@/lib/use-install-action";
import { useIsEditor } from "@/state/auth";
import { useDownloadsActions } from "@/state/downloads";
import { useConsole, useScreenActive } from "../../core/context";
import { folderName, isActiveJob, jobProgress, primaryPlan, removalPlan, secondaryActions } from "../../data/game-actions";
import { defaultVersion, gameMetaItems, gameStateTags, withBookmark } from "../../data/game-view";

/** Told to the player wherever an action only exists in the desktop app. */
export function desktopOnlyReason(): string {
  return t("That needs the Ludex desktop app. The browser build can browse and download.");
}

/**
 * Favourite, for one game.
 *
 * Same request and same invalidations as `useBookmark` in `lib/hooks`, which
 * the Console cannot use as it is: its optimistic update reads `.items` on
 * every query under the library root, and the Console keeps the paged library
 * (`useLibraryGames`, an infinite query) under that root, so the shared hook
 * throws before the request is ever sent. This one patches both shapes.
 */
function useGameBookmark() {
  const queryClient = useQueryClient();
  const { toast } = useConsole();
  return useMutation({
    mutationFn: ({ id, bookmarked }: { id: number; bookmarked: boolean }) => api.setBookmark(id, bookmarked),
    onMutate: async ({ id, bookmarked }) => {
      await queryClient.cancelQueries({ queryKey: qk.games.root });
      queryClient.setQueriesData<unknown>({ queryKey: qk.games.root }, (current: unknown) => withBookmark(current, id, bookmarked));
      queryClient.setQueryData<unknown>(qk.paletteGames, (current: unknown) => withBookmark(current, id, bookmarked));
      const previous = queryClient.getQueryData<GameDetail>(qk.game.detail(id));
      queryClient.setQueryData<GameDetail>(qk.game.detail(id), (current) => (current ? { ...current, bookmarked } : current));
      return { previous };
    },
    onError: (error: Error, { id }, context) => {
      if (context?.previous) queryClient.setQueryData(qk.game.detail(id), context.previous);
      toast({ title: t("Bookmark not saved"), description: error.message, tone: "danger" });
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: qk.games.root });
      void queryClient.invalidateQueries({ queryKey: qk.game.root });
    },
  });
}

/**
 * Everything the game page knows and can do, wired once.
 *
 * The hooks are the desktop page's own (`useInstallAction`, `useUpdateGame`,
 * the session hooks); the Console only changes how each action
 * is confirmed and where its result is reported.
 */
export function useGameModel(game: GameDetail, offline: boolean) {
  const { nav, launch, toast, confirm, choose, keyboard, session } = useConsole();
  const active = useScreenActive();
  const queryClient = useQueryClient();
  const isEditor = useIsEditor();
  const desktop = isNative();
  const gameId = game.id;

  const installedMap = useInstalledMap();
  const installed = installedMap.get(gameId);
  const updates = useUpdateMap();
  const update = updates.get(gameId);
  const downloads = useDownloadsActions();
  const bookmark = useGameBookmark();
  const updateGame = useUpdateGame();
  const resumeGame = useResumeGame();
  const forceClose = useForceCloseGame(gameId);
  const playtime = useGamePlaytime(gameId, active);

  // The live session: the desktop poll first, then the game this Console
  // started itself (the only one a browser session can know about).
  const sessionQuery = useGameSession(gameId, active);
  const polled = sessionForGame(sessionQuery.data, gameId);
  const consoleSession = session.runningGame?.gameId === gameId ? session.runningGame : null;
  const runningSessionId = polled?.sessionId ?? consoleSession?.sessionId ?? null;
  const running = runningSessionId !== null;

  const [versionId, setVersionId] = useState<number | null>(null);
  const version = useMemo(() => defaultVersion(game, versionId), [game, versionId]);
  /** The version the install sheet is open for; `null` keeps it closed. */
  const [installTarget, setInstallTarget] = useState<GameVersion | null>(null);

  const action = useInstallAction(gameId, {
    installed: Boolean(installed),
    update: Boolean(update),
    running,
    // The demo build has an in-browser job manager, so installs are real there.
    desktop: installsAvailable(),
    archiveAvailable: game.versionCount > 0,
  });
  const job = isActiveJob(action.activeJob) ? action.activeJob : undefined;

  const primary = primaryPlan({
    action,
    label: action.label,
    offline,
    installBytes: version?.size ?? null,
    installedVersion: installed?.version ?? null,
    installsAvailable: installsAvailable(),
  });
  const secondary = secondaryActions({
    update: action.update && Boolean(update),
    running,
    job,
    primaryResumes: action.intent === "resume-install",
  });
  const progress = job ? jobProgress(job) : null;
  const meta = gameMetaItems({ game, installed, playtimeSeconds: playtime.data?.totalSeconds ?? null });
  const tags = gameStateTags({
    installed: Boolean(installed),
    running,
    update: Boolean(update),
    updateLabel: update?.latestVersionLabel ?? null,
    job: job ?? null,
    percent: action.percent,
    phaseLabel: job ? installPhaseLabel(job.phase) : null,
    bookmarked: game.bookmarked,
    earlyAccess: game.earlyAccess,
    kind: game.kind,
    offline,
    archiveMissing: game.versionCount === 0,
  });

  const fail = useCallback(
    (title: string, cause: unknown) => toast({ title, description: errorMessage(cause), tone: "danger" }),
    [toast],
  );

  const resumeInfo = useMemo(
    () => ({ title: game.title, version: version?.version, executable: game.launch.executable }),
    [game.title, game.launch.executable, version?.version],
  );

  const openInstall = useCallback(
    (target?: GameVersion | null) => {
      const next = target ?? version;
      if (!next) {
        toast({ title: t("Not available"), description: t("No archive is available for this game on the server."), tone: "danger" });
        return;
      }
      setInstallTarget(next);
    },
    [toast, version],
  );

  const runPrimary = () => {
    switch (action.intent) {
      case "resume-session":
        resumeGame.mutate(gameId);
        break;
      case "play":
        launch(
          { id: gameId, title: game.title, coverUrl: game.coverUrl, backgroundUrl: game.backgroundUrl },
          installed?.executable ?? game.launch.executable,
        );
        break;
      case "open-downloads":
        nav.switchTab("downloads");
        break;
      case "install":
        openInstall();
        break;
      case "download":
        void downloadGame(gameId, version?.id).catch((cause: unknown) => fail(t("Download did not start"), cause));
        break;
      case "resume-install":
        if (action.job) {
          void downloads.resume(action.job, resumeInfo).catch((cause: unknown) => fail(t("Could not resume the install"), cause));
        }
        break;
    }
  };

  const toggleFavourite = () => {
    if (offline) {
      toast({ title: t("Not available"), description: t("This device is offline. Installed games still play."), tone: "danger" });
      return;
    }
    bookmark.mutate(
      { id: gameId, bookmarked: !game.bookmarked },
      {
        onSuccess: () =>
          toast({ title: game.bookmarked ? t("Removed from favourites") : t("Added to favourites"), description: game.title }),
      },
    );
  };

  const runUpdate = () => {
    if (!update) return;
    updateGame.mutate({ id: gameId, title: game.title });
  };

  const closeGame = async () => {
    if (!runningSessionId) return;
    const ok = await confirm({
      danger: true,
      title: t("Force close {title}?", { title: game.title }),
      message: t("Use this when the game will not exit. Unsaved progress may be lost: Ludex ends the game's whole process tree."),
      confirmLabel: t("Force close"),
    });
    if (!ok) return;
    forceClose.mutate(runningSessionId, {
      onSuccess: () => {
        if (consoleSession) session.setRunningGame(null);
      },
    });
  };

  const pauseInstall = () => {
    if (job) void downloads.pause(job.jobId).catch((cause: unknown) => fail(t("Could not pause the install"), cause));
  };
  const resumeInstall = () => {
    if (job) void downloads.resume(job, resumeInfo).catch((cause: unknown) => fail(t("Could not resume the install"), cause));
  };
  const cancelInstall = async () => {
    if (!job) return;
    const ok = await confirm({
      danger: true,
      title: t("Cancel this install?"),
      message: t("The files downloaded so far for {title} are discarded.", { title: game.title }),
      confirmLabel: t("Cancel install"),
      cancelLabel: t("Keep installing"),
    });
    if (ok) void downloads.cancel(job.jobId).catch((cause: unknown) => fail(t("Could not cancel the install"), cause));
  };

  const addToCollection = async () => {
    let own: { id: number; name: string; gameCount: number }[];
    try {
      const all = await queryClient.fetchQuery({ queryKey: qk.collections.root, queryFn: () => api.listCollections(), staleTime: 30_000 });
      own = all.filter((collection) => collection.owned && collection.kind === "manual");
    } catch (cause) {
      fail(t("Could not load your collections"), cause);
      return;
    }
    const NEW = -1;
    const picked = await choose<number>({
      title: t("Add to collection"),
      message: game.title,
      options: [
        ...own.map((collection) => ({
          value: collection.id,
          label: collection.name,
          detail: tn(collection.gameCount, "1 game", "{count} games"),
        })),
        { value: NEW, label: t("New collection"), detail: t("Name it with the on-screen keyboard") },
      ],
    });
    if (picked === null) return;
    try {
      if (picked === NEW) {
        const name = (await keyboard({ title: t("Collection name"), maxLength: 80, submitLabel: t("Create") }))?.trim();
        if (!name) return;
        const collection = await api.createCollection({ name, gameIds: [gameId] });
        await queryClient.invalidateQueries({ queryKey: qk.collections.root });
        toast({ title: t("Collection created"), description: t("{game} is the first game in {collection}.", { game: game.title, collection: collection.name }), tone: "success" });
        return;
      }
      const target = own.find((collection) => collection.id === picked);
      const result = await api.addCollectionGames(picked, [gameId]);
      await queryClient.invalidateQueries({ queryKey: qk.collections.root });
      await queryClient.invalidateQueries({ queryKey: qk.collections.detail(picked) });
      toast({
        title: result.added ? t("Added to collection") : t("Already in that collection"),
        description: target?.name,
        tone: result.added ? "success" : "default",
      });
    } catch (cause) {
      fail(t("Could not add the game"), cause);
    }
  };

  /** Uninstall, unlink or drop a launcher entry, after one danger confirm. */
  const removeInstall = async () => {
    if (!installed) return;
    const plan = removalPlan(installed, game.title);
    const ok = await confirm({ danger: true, title: plan.title, message: plan.message, confirmLabel: plan.confirmLabel });
    if (!ok) return;
    try {
      if (plan.kind === "unlink") {
        await native.unlinkInstallation(gameId);
        void queryClient.invalidateQueries({ queryKey: qk.recentGames.root });
        void queryClient.invalidateQueries({ queryKey: qk.game.detail(gameId) });
      } else {
        await native.uninstallGame(gameId);
      }
      void queryClient.invalidateQueries({ queryKey: qk.installed });
      toast(
        plan.kind === "unlink"
          ? { title: t("{title} removed from Ludex", { title: game.title }), description: t("The files were left where they are.") }
          : {
              title: t("Game removed"),
              description:
                plan.kind === "launcher"
                  ? t("The launcher entry was removed. Its files were not touched.")
                  : t("{title} was uninstalled from this machine.", { title: game.title }),
            },
      );
    } catch (cause) {
      fail(plan.kind === "uninstall" ? t("Could not uninstall") : t("Could not remove the game"), cause);
    }
  };

  /** A linked folder, deleted for good: counted first, then a typed check. */
  const deleteAdoptedFiles = async () => {
    if (!installed) return;
    try {
      const preview = await native.deleteAdoptedInstallation(gameId);
      const expected = folderName(preview.folder);
      const ok = await confirm({
        danger: true,
        title: t("Uninstall {title} and delete its files?", { title: game.title }),
        message: t("{size} in {files} will be deleted from {folder}. This cannot be undone. You will type the folder name to confirm.", {
          size: formatBytes(preview.sizeBytes),
          files: tn(preview.fileCount, "1 file", "{count} files"),
          folder: preview.folder,
        }),
        confirmLabel: preview.missing ? t("Remove the stale entry") : t("Delete the folder"),
      });
      if (!ok) return;
      const typed = await keyboard({ title: t("Type {name} to confirm", { name: expected }), submitLabel: t("Delete") });
      if (typed === null) return;
      if (typed.trim() !== expected) {
        toast({ title: t("Nothing was deleted"), description: t("The name did not match {name}.", { name: expected }), tone: "danger" });
        return;
      }
      const result = await native.deleteAdoptedInstallation(gameId, preview.folder);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: qk.installed }),
        queryClient.invalidateQueries({ queryKey: qk.recentGames.root }),
        queryClient.invalidateQueries({ queryKey: qk.game.detail(gameId) }),
        queryClient.invalidateQueries({ queryKey: qk.games.root }),
      ]);
      toast({
        title: result.deleted ? t("{title} deleted", { title: game.title }) : t("{title} removed from Ludex", { title: game.title }),
        description: result.deleted ? result.folder : (result.warnings[0] ?? t("The folder was already gone.")),
        tone: "success",
      });
    } catch (cause) {
      fail(t("Could not delete the folder"), cause);
    }
  };

  return {
    game,
    gameId,
    offline,
    desktop,
    isEditor,
    installed,
    update,
    running,
    playtime: playtime.data ?? null,
    version,
    setVersionId,
    installTarget,
    setInstallTarget,
    action,
    job,
    primary,
    secondary,
    progress,
    meta,
    tags,
    busy: {
      resume: resumeGame.isPending,
      update: updateGame.isPending,
      close: forceClose.isPending,
      favourite: bookmark.isPending,
    },
    runPrimary,
    openInstall,
    toggleFavourite,
    runUpdate,
    closeGame,
    pauseInstall,
    resumeInstall,
    cancelInstall,
    addToCollection,
    removeInstall,
    deleteAdoptedFiles,
    fail,
  };
}

export type GameModel = ReturnType<typeof useGameModel>;

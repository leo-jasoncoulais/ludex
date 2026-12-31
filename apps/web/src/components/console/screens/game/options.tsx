import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AppWindow,
  CircleCheck,
  FileArchive,
  FileCog,
  FolderCog,
  Gauge,
  Layers,
  LockKeyhole,
  LockKeyholeOpen,
  MonitorCog,
  Plus,
  RefreshCw,
  Rocket,
  Sun,
  SquareTerminal,
  Trash2,
  TriangleAlert,
  Variable,
  Volume2,
  Waves,
  Wrench,
} from "lucide-react";
import {
  advancedWarning,
  tier2Explanation,
  tier2Label,
  tierOneDescription,
  tierOneTitle,
} from "@/components/game/settings-tiers-copy";
import { api } from "@/lib/api";
import { availableFilters } from "@/lib/display-profile";
import { formatBytes } from "@/lib/format";
import { t } from "@/lib/i18n";
import { applyableSteps, consentDownloads, manualSteps, totalDownloadBytes } from "@/lib/make-it-run";
import { native } from "@/lib/native";
import { qk } from "@/lib/query-keys";
import {
  AUDIO_DEVICE_ENV_KEY,
  readTier2Switch,
  setAdvancedTiersUnlocked,
  tier2SwitchesFor,
  tierOneState,
  useAdvancedTiersUnlocked,
  withTier2Switch,
  type LaunchOptionsTier2Switch,
  type Tier2SwitchId,
} from "@/lib/settings-tiers";
import type { LaunchMode, LaunchOptions } from "@/lib/types";
import { useConsole } from "../../core/context";
import {
  LAUNCH_MODES,
  baseName,
  compatToolOptions,
  envEntries,
  executableOptions,
  frameLimitLabel,
  launchModeDetail,
  launchModeLabel,
  parseEnvLine,
  parseResolution,
  resolutionOptions,
  resolutionValue,
  stepFrameLimit,
  switchBlockedReason,
  withEnv,
} from "../../data/game-options";
import { ChoiceRow, Row, Spinner, StepperRow, ToggleRow } from "../../ui/controls";
import { desktopOnlyReason, type GameModel } from "./model";
import { Block, Note, SectionScroller } from "./parts";

function switchIcon(id: Tier2SwitchId) {
  switch (id) {
    case "wrapper":
      return <AppWindow aria-hidden="true" />;
    case "frameLimit":
      return <Gauge aria-hidden="true" />;
    case "hdr":
      return <Sun aria-hidden="true" />;
    case "adaptiveSync":
      return <Waves aria-hidden="true" />;
    case "overlay":
      return <Layers aria-hidden="true" />;
    case "audioDevice":
      return <Volume2 aria-hidden="true" />;
  }
}

/**
 * How the game starts: the program, its arguments, the compatibility layer
 * and the per-game switches. Each change is written at once, the way the
 * desktop's switches do; the raw settings stay behind the Advanced lock.
 */
export function OptionsSection({ model }: { model: GameModel }) {
  const { gameId, game, installed, desktop, isEditor, offline } = model;
  const { toast, confirm, choose, keyboard } = useConsole();
  const queryClient = useQueryClient();
  const unlocked = useAdvancedTiersUnlocked();
  const [busy, setBusy] = useState<string | null>(null);
  const canTune = desktop && Boolean(installed);

  const optionsQuery = useQuery({
    queryKey: qk.launchOptions(gameId),
    queryFn: () => native.getLaunchOptions(gameId),
    enabled: canTune,
    staleTime: 15_000,
    retry: false,
  });
  const scanQuery = useQuery({ queryKey: qk.compatScan, queryFn: () => native.compatScan(), enabled: desktop, staleTime: 60_000, retry: false });
  const diagnosisQuery = useQuery({
    queryKey: qk.makeItRun(gameId),
    queryFn: () => native.makeItRunDiagnose(gameId),
    enabled: canTune,
    staleTime: 15_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const overlayQuery = useQuery({ queryKey: qk.overlay.status, queryFn: () => native.overlayStatus(), enabled: desktop, staleTime: 15_000, retry: false });
  const executablesQuery = useQuery({
    queryKey: qk.gameExecutables.forGame(gameId),
    queryFn: () => native.listGameExecutables(gameId),
    enabled: canTune,
    staleTime: 30_000,
    retry: false,
  });
  const prefixQuery = useQuery({
    queryKey: qk.prefixInfo(gameId),
    queryFn: () => native.winePrefixInfo(gameId),
    enabled: canTune && unlocked,
    staleTime: 30_000,
    retry: false,
  });

  const options = optionsQuery.data;
  const scan = scanQuery.data;
  const diagnosis = diagnosisQuery.data;
  const linux = Boolean(scan?.linux);
  const overlayDisabled = overlayQuery.data?.disabledGames?.includes(gameId) ?? false;
  const wrapperOn = options ? readTier2Switch({ options, overlayDisabled }, "wrapper") : false;

  const readiness = tierOneState({
    ready: diagnosis ? diagnosis.ready : null,
    platform: diagnosis?.platform ?? scan?.platform ?? "linux",
    windowsGame: diagnosis?.windowsGame ?? true,
    mode: options?.mode ?? "auto",
    issues: diagnosis?.issues ?? [],
  });
  const applyable = useMemo(() => applyableSteps(diagnosis), [diagnosis]);
  const manual = useMemo(() => manualSteps(diagnosis), [diagnosis]);

  const nativeReason = !desktop
    ? desktopOnlyReason()
    : !installed
      ? t("Install the game on this device first.")
      : optionsQuery.isError
        ? t("The launch settings of this game could not be read.")
        : t("Loading");
  const locked = !options || busy !== null;

  /** Write the profile and let the readers that depend on it refetch. */
  const persist = async (next: LaunchOptions, key = "options") => {
    if (busy) return;
    setBusy(key);
    try {
      const saved = await native.setLaunchOptions(gameId, next);
      queryClient.setQueryData(qk.launchOptions(gameId), saved);
      void queryClient.invalidateQueries({ queryKey: qk.prefixInfo(gameId) });
      void queryClient.invalidateQueries({ queryKey: qk.protondb(gameId) });
    } catch (cause) {
      model.fail(t("Could not save this switch"), cause);
    } finally {
      setBusy(null);
    }
  };

  const toggle = async (id: Tier2SwitchId, enabled: boolean) => {
    if (!options) return;
    if (id === "overlay") {
      setBusy(id);
      try {
        const status = await native.setOverlayGameDisabled(gameId, !enabled);
        queryClient.setQueryData(qk.overlay.status, status);
        toast({ title: enabled ? t("Overlay turned on for this game") : t("Overlay turned off for this game"), tone: "success" });
      } catch (cause) {
        model.fail(t("Could not update the overlay"), cause);
      } finally {
        setBusy(null);
      }
      return;
    }
    let device = options.env[AUDIO_DEVICE_ENV_KEY] ?? "";
    if (id === "audioDevice" && enabled) {
      const typed = await keyboard({
        title: t("Audio device"),
        value: device,
        placeholder: "alsa_output.pci-0000_00_1f.3.hdmi-stereo",
        submitLabel: t("Save"),
      });
      if (!typed?.trim()) return;
      device = typed.trim();
    }
    await persist(withTier2Switch(options, id as LaunchOptionsTier2Switch, enabled, device), id);
  };

  const runFix = async () => {
    if (applyable.length === 0) {
      const step = manual[0] ?? diagnosis?.steps[0];
      const again = await confirm({
        title: step?.title ?? tierOneTitle("needsFix"),
        message: step?.manual?.detail ?? step?.detail ?? diagnosis?.summary ?? tierOneDescription(readiness.status, readiness.cause),
        confirmLabel: t("Check again"),
        cancelLabel: t("Close"),
      });
      if (again) void diagnosisQuery.refetch();
      return;
    }
    const downloads = consentDownloads(applyable);
    if (downloads.length > 0) {
      const ok = await confirm({
        title: t("Fix this game"),
        message: t("Ludex downloads and installs what this game needs: {items} ({size}).", {
          items: downloads.map((step) => step.title).join(", "),
          size: formatBytes(totalDownloadBytes(applyable)),
        }),
        confirmLabel: t("Download and fix"),
      });
      if (!ok) return;
    }
    setBusy("fix");
    try {
      const result = await native.makeItRunApply(
        gameId,
        applyable.map((step) => step.id),
        true,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: qk.makeItRun(gameId) }),
        queryClient.invalidateQueries({ queryKey: qk.compatScan }),
        queryClient.invalidateQueries({ queryKey: qk.launchOptions(gameId) }),
      ]);
      if (result.failed) {
        toast({ title: t("The fix did not finish"), description: result.steps.find((step) => step.status === "failed")?.message ?? "", tone: "danger" });
      } else if (result.cancelled) {
        toast({ title: t("Nothing else was installed") });
      } else {
        toast({
          title: result.diagnosis.ready ? t("Game fixed") : t("Step finished"),
          description: result.diagnosis.ready ? t("Start the game once to confirm.") : t("Check this game again to see what is left."),
          tone: result.diagnosis.ready ? "success" : "default",
        });
      }
    } catch (cause) {
      model.fail(t("Could not fix the game"), cause);
    } finally {
      setBusy(null);
    }
  };

  /* ------------------------------ startup command ------------------------- */

  const currentExecutable = installed?.executable ?? game.launch.executable ?? null;
  const executables = useMemo(
    () => executableOptions(executablesQuery.data?.entries ?? [], currentExecutable),
    [executablesQuery.data, currentExecutable],
  );

  const setExecutable = async (path: string) => {
    setBusy("executable");
    try {
      const checked = await native.checkGameExecutable(gameId, path);
      await native.setExecutable(gameId, checked);
      await queryClient.invalidateQueries({ queryKey: qk.installed });
      toast({ title: t("Startup command saved"), description: baseName(checked), tone: "success" });
    } catch (cause) {
      model.fail(t("Could not save"), cause);
    } finally {
      setBusy(null);
    }
  };

  const editArguments = async () => {
    const typed = await keyboard({
      title: t("Launch arguments"),
      value: game.launch.parameters ?? "",
      placeholder: "-windowed -novid",
      submitLabel: t("Save"),
    });
    if (typed === null) return;
    setBusy("arguments");
    try {
      await api.patchGame(game.id, {
        launch: {
          executable: game.launch.executable,
          parameters: typed.trim() || null,
          installerExecutable: game.launch.installerExecutable,
          uninstallerExecutable: game.launch.uninstallerExecutable,
        },
      });
      await queryClient.invalidateQueries({ queryKey: qk.game.detail(game.id) });
      toast({ title: t("Startup command saved"), tone: "success" });
    } catch (cause) {
      model.fail(t("Could not save"), cause);
    } finally {
      setBusy(null);
    }
  };

  /* --------------------------------- advanced ----------------------------- */

  const addVariable = async (seed?: string) => {
    if (!options) return;
    const typed = await keyboard({ title: t("Environment variable"), value: seed ?? "", placeholder: "DXVK_HUD=fps", submitLabel: t("Save") });
    if (typed === null) return;
    const parsed = parseEnvLine(typed);
    if (!parsed.ok) {
      toast({ title: t("Not saved"), description: parsed.error, tone: "danger" });
      return;
    }
    await persist(withEnv(options, parsed.entry.key, parsed.entry.value), "env");
  };

  const openVariable = async (key: string, value: string) => {
    if (!options) return;
    const pick = await choose<"edit" | "remove">({
      title: key,
      message: value,
      options: [
        { value: "edit", label: t("Edit") },
        { value: "remove", label: t("Remove") },
      ],
    });
    if (pick === "edit") {
      const typed = await keyboard({ title: key, value, submitLabel: t("Save") });
      if (typed !== null) await persist(withEnv(options, key, typed), "env");
    } else if (pick === "remove") {
      await persist(withEnv(options, key, null), "env");
    }
  };

  const editText = async (title: string, value: string, apply: (next: string) => LaunchOptions, kind?: "number") => {
    const typed = await keyboard({ title, value, kind, submitLabel: t("Save") });
    if (typed === null) return;
    await persist(apply(typed.trim()), "advanced");
  };

  const resetPrefix = async () => {
    const ok = await confirm({
      danger: true,
      title: t("Reset the Wine prefix?"),
      message: t("The Windows folder of {title} is deleted and recreated empty on the next launch. Saves kept inside it are lost unless they are backed up.", {
        title: game.title,
      }),
      confirmLabel: t("Reset prefix"),
    });
    if (!ok) return;
    setBusy("prefix");
    try {
      await native.resetWinePrefix(gameId);
      await prefixQuery.refetch();
      toast({ title: t("Wine prefix deleted"), description: t("It is recreated empty on the next launch."), tone: "success" });
    } catch (cause) {
      model.fail(t("Could not delete the prefix"), cause);
    } finally {
      setBusy(null);
    }
  };

  const switches = tier2SwitchesFor(linux || !desktop);
  const variables = options ? envEntries(options.env, [AUDIO_DEVICE_ENV_KEY]) : [];
  const filters = availableFilters(scan?.gamescope);

  return (
    <SectionScroller testId="game-options">
      {!desktop && <Note>{t("Launch options are stored by the Ludex desktop app, next to the installed game. They are shown here so you know what exists; open this page on the device that runs the game to change them.")}</Note>}

      <Block title={t("Launch setup")}>
        <Row
          label={canTune ? tierOneTitle(readiness.status) : t("Ready check")}
          detail={
            canTune
              ? diagnosisQuery.isError
                ? t("Ludex could not check this game.")
                : tierOneDescription(readiness.status, readiness.cause)
              : t("Ludex checks what the game needs and fixes what it can.")
          }
          icon={
            busy === "fix" || (canTune && readiness.status === "checking" && !diagnosisQuery.isError) ? (
              <Spinner />
            ) : readiness.status === "needsFix" ? (
              <TriangleAlert aria-hidden="true" />
            ) : (
              <CircleCheck aria-hidden="true" />
            )
          }
          value={
            !canTune
              ? undefined
              : readiness.status === "needsFix"
                ? applyable.length > 0
                  ? t("Fix this game")
                  : t("Show me what to do")
                : t("Check again")
          }
          disabled={!canTune || busy !== null}
          reason={nativeReason}
          onPress={() => {
            if (readiness.status === "needsFix") void runFix();
            else void diagnosisQuery.refetch();
          }}
          data-testid="options-ready"
        />
        <ChoiceRow
          label={t("Executable")}
          detail={t("The program that starts the game on this device.")}
          icon={<Rocket aria-hidden="true" />}
          value={currentExecutable ?? ""}
          title={t("Executable")}
          options={executables.length > 0 ? executables : [{ value: currentExecutable ?? "", label: currentExecutable ? baseName(currentExecutable) : t("Automatic") }]}
          onChange={(path) => void setExecutable(path)}
          disabled={!canTune || executablesQuery.isPending || busy !== null}
          reason={canTune && executablesQuery.isError ? t("The install folder could not be read.") : nativeReason}
          data-testid="options-executable"
        />
        <Row
          label={t("Launch arguments")}
          detail={
            isEditor
              ? t("Added after the program for everyone who installs this game.")
              : t("Set for the whole library by an editor.")
          }
          icon={<SquareTerminal aria-hidden="true" />}
          value={game.launch.parameters || t("None")}
          kind="nav"
          disabled={!isEditor || offline || busy !== null}
          reason={!isEditor ? t("Only library editors can change the launch arguments.") : t("This device is offline. Installed games still play.")}
          onPress={() => void editArguments()}
          data-testid="options-arguments"
        />
      </Block>

      <Block title={t("Per game")} description={t("Each switch changes one value in this game's profile, so every change is visible and reversible.")}>
        {switches.map((entry) => {
          const blocked = options ? switchBlockedReason(entry.id, { scan, wrapperOn, overlayKnown: overlayQuery.isPending || Boolean(overlayQuery.data) }) : null;
          const enabled = options ? readTier2Switch({ options, overlayDisabled }, entry.id) : false;
          const device = options?.env[AUDIO_DEVICE_ENV_KEY] ?? "";
          if (entry.id === "frameLimit" && options && enabled && !blocked) {
            const refresh = options.display.refresh;
            return (
              <StepperRow
                key={entry.id}
                label={tier2Label(entry.id)}
                detail={tier2Explanation(entry.id, { enabled, blockedReason: null, frameLimit: refresh, device })}
                icon={switchIcon(entry.id)}
                value={frameLimitLabel(refresh)}
                canDecrease={refresh > 0}
                canIncrease={stepFrameLimit(refresh, 1) !== refresh}
                disabled={busy !== null}
                onStep={(delta) => void persist({ ...options, display: { ...options.display, refresh: stepFrameLimit(refresh, delta) } }, entry.id)}
              />
            );
          }
          return (
            <ToggleRow
              key={entry.id}
              label={tier2Label(entry.id)}
              detail={tier2Explanation(entry.id, { enabled, blockedReason: blocked, frameLimit: options?.display.refresh ?? 0, device })}
              icon={switchIcon(entry.id)}
              checked={enabled}
              onChange={(next) => void toggle(entry.id, next)}
              disabled={locked || Boolean(blocked)}
              reason={blocked ?? nativeReason}
              data-testid={`options-switch-${entry.id}`}
            />
          );
        })}
      </Block>

      <Block title={t("Advanced")} description={unlocked ? advancedWarning() : t("The raw launch settings: compatibility layer, environment variables, Wine prefix, resolution.")}>
        <Row
          label={unlocked ? t("Lock advanced view") : t("Unlock advanced view")}
          detail={unlocked ? t("Hides the raw settings again. Nothing is reset.") : t("Unsupported: a hand-edited launch can stop the game from starting.")}
          icon={unlocked ? <LockKeyholeOpen aria-hidden="true" /> : <LockKeyhole aria-hidden="true" />}
          onPress={() => setAdvancedTiersUnlocked(!unlocked)}
          data-testid="options-advanced"
        />
        {unlocked && (
          <>
            <ChoiceRow<LaunchMode>
              label={t("Launch mode")}
              detail={launchModeDetail(options?.mode ?? "auto")}
              icon={<Wrench aria-hidden="true" />}
              value={options?.mode ?? "auto"}
              options={LAUNCH_MODES.map((mode) => ({ value: mode, label: launchModeLabel(mode), detail: launchModeDetail(mode) }))}
              onChange={(mode) => options && void persist({ ...options, mode }, "advanced")}
              disabled={locked}
              reason={nativeReason}
            />
            <ChoiceRow
              label={t("Compatibility tool")}
              icon={<Layers aria-hidden="true" />}
              value={options?.toolId ?? ""}
              options={compatToolOptions(scan?.tools ?? [], options?.toolId ?? "")}
              onChange={(toolId) => options && void persist({ ...options, toolId }, "advanced")}
              disabled={locked}
              reason={nativeReason}
            />
            <Row
              label={t("Steam app id")}
              detail={t("Lets Proton apply the fixes written for this game.")}
              icon={<FileCog aria-hidden="true" />}
              value={options?.steamAppId ? String(options.steamAppId) : t("None")}
              kind="nav"
              disabled={locked}
              reason={nativeReason}
              onPress={() =>
                options &&
                void editText(
                  t("Steam app id"),
                  options.steamAppId ? String(options.steamAppId) : "",
                  (next) => ({ ...options, steamAppId: /^\d+$/.test(next) && Number(next) > 0 ? Number(next) : null }),
                  "number",
                )
              }
            />
            <Row
              label={t("Working directory")}
              icon={<FolderCog aria-hidden="true" />}
              value={options?.workingDir || t("Default")}
              kind="nav"
              disabled={locked}
              reason={nativeReason}
              onPress={() => options && void editText(t("Working directory"), options.workingDir, (next) => ({ ...options, workingDir: next }))}
            />
            <Row
              label={t("Wine prefix")}
              detail={
                prefixQuery.data
                  ? `${prefixQuery.data.path} · ${prefixQuery.data.exists ? formatBytes(prefixQuery.data.sizeBytes) : t("Not created yet")}`
                  : undefined
              }
              icon={<FolderCog aria-hidden="true" />}
              value={options?.prefixPath ? t("Custom") : t("Default")}
              kind="nav"
              disabled={locked}
              reason={nativeReason}
              onPress={() => options && void editText(t("Wine prefix"), options.prefixPath, (next) => ({ ...options, prefixPath: next }))}
            />
            <Row
              tone="danger"
              label={t("Reset prefix")}
              detail={t("Deletes the Windows folder of this game. It is recreated empty on the next launch.")}
              icon={busy === "prefix" ? <Spinner /> : <Trash2 aria-hidden="true" />}
              disabled={locked || !prefixQuery.data?.exists}
              reason={options ? t("This game has no Wine prefix yet.") : nativeReason}
              onPress={() => void resetPrefix()}
            />
            {wrapperOn && options && (
              <>
                <ChoiceRow
                  label={t("Resolution")}
                  icon={<MonitorCog aria-hidden="true" />}
                  value={resolutionValue(options.display)}
                  options={resolutionOptions(options.display)}
                  onChange={(value) => {
                    const size = parseResolution(value);
                    if (size) void persist({ ...options, display: { ...options.display, ...size } }, "advanced");
                  }}
                  disabled={locked}
                />
                {filters.length > 0 && (
                  <ChoiceRow
                    label={t("Scaling filter")}
                    icon={<MonitorCog aria-hidden="true" />}
                    value={options.display.filter}
                    options={[{ value: "", label: t("Default") }, ...filters.map((filter) => ({ value: filter, label: filter.toUpperCase() }))]}
                    onChange={(filter) => void persist({ ...options, display: { ...options.display, filter } }, "advanced")}
                    disabled={locked}
                  />
                )}
              </>
            )}
            {variables.map((entry) => (
              <Row
                key={entry.key}
                label={entry.key}
                icon={<Variable aria-hidden="true" />}
                value={entry.value || "—"}
                kind="nav"
                disabled={locked}
                onPress={() => void openVariable(entry.key, entry.value)}
              />
            ))}
            <Row
              label={t("Add an environment variable")}
              detail={t("Typed as NAME=value with the on-screen keyboard.")}
              icon={<Plus aria-hidden="true" />}
              disabled={locked}
              reason={nativeReason}
              onPress={() => void addVariable()}
              data-testid="options-env-add"
            />
          </>
        )}
      </Block>

      <Block title={t("Diagnostics")}>
        <DiagnosticsRow model={model} />
        <Row
          label={t("Check again")}
          detail={t("Scans this machine for compatibility tools and reads the game's needs again.")}
          icon={<RefreshCw aria-hidden="true" />}
          disabled={!desktop || busy !== null}
          reason={nativeReason}
          onPress={() => {
            void scanQuery.refetch();
            void diagnosisQuery.refetch();
            void executablesQuery.refetch();
          }}
        />
      </Block>
    </SectionScroller>
  );
}

/** One press, one zip: the redacted launch report the desktop also builds. */
export function DiagnosticsRow({ model }: { model: GameModel }) {
  const { toast } = useConsole();
  const [busy, setBusy] = useState(false);
  const available = model.desktop && Boolean(model.installed);
  const collect = async () => {
    setBusy(true);
    try {
      const bundle = await native.launchDiagnosticsBundle(model.gameId);
      toast({ title: t("Diagnostics bundle saved"), description: `${bundle.fileName} · ${formatBytes(bundle.bytes)} · ${bundle.path}`, tone: "success" });
    } catch (cause) {
      model.fail(t("Could not build the diagnostics bundle"), cause);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Row
      label={t("Diagnostics bundle")}
      detail={t("Saves the launch plan, the last logs and this machine's setup in one zip, with personal paths removed.")}
      icon={busy ? <Spinner /> : <FileArchive aria-hidden="true" />}
      disabled={!available || busy}
      reason={model.desktop ? t("Install the game on this device first.") : desktopOnlyReason()}
      onPress={() => void collect()}
      data-testid="game-diagnostics"
    />
  );
}

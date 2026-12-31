import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { setConsoleShellEnabled, useConsoleShellFlag } from "@/lib/console-flag";
import { canToggle, planCounts, toggleExplanation } from "@/lib/console-session";
import { formatDate } from "@/lib/format";
import { localePickerEntries, localeSourceLabel, statusLabel, t, useI18n } from "@/lib/i18n";
import { installBridge } from "@/lib/install";
import { keepAwakeLabels, keepAwakeSentence, useInhibitStatus } from "@/lib/keep-awake";
import { isNative, native } from "@/lib/native";
import { qk } from "@/lib/query-keys";
import type { ConsoleSessionStatus, LocalSettings } from "@/lib/types";
import { useAuth } from "@/state/auth";
import { usePreferences, type PreferencesStatus } from "@/state/preferences";
import { useConsole } from "../../core/context";
import { ChoiceRow, Row, Section, ToggleRow } from "../../ui/controls";
import { InfoRow, PresetRow, attempt, resumeRowsAfterRemount } from "./parts";
import { desktopOnlyReason, useDeviceSettings } from "./use-device-settings";

/* --------------------------------------------------------------------------
   General: the language, how this device starts Ludex, how long it stays
   awake, and the preferences that follow the account.
   -------------------------------------------------------------------------- */

/** Minutes the machine is kept awake after the last job; the desktop bounds it to 0..60. */
const KEEP_AWAKE_MINUTES = [0, 1, 2, 5, 10, 15, 20, 30, 45, 60] as const;

/**
 * "Only this device" is a choice about the next language change, not a stored
 * setting. It outlives the remount a language change causes.
 */
let deviceOnlyChoice: boolean | null = null;

function syncLabel(status: PreferencesStatus): string {
  switch (status) {
    case "idle":
      return t("Not signed in");
    case "loading":
      return t("Checking the server…");
    case "synced":
      return t("Synced");
    case "pending":
      return t("Saving…");
    case "offline":
      return t("Offline");
    case "conflict":
      return t("Conflict");
    case "error":
      return t("Sync failed");
  }
}

export function GeneralSection() {
  const api = useConsole();
  const { confirm, choose, keyboard, toast } = api;
  const { locale, source, deviceOverride, setLocale, clearDeviceOverride } = useI18n();
  const { user, updateLocale } = useAuth();
  const device = useDeviceSettings();
  const client = useQueryClient();
  const consoleShell = useConsoleShellFlag();
  const inhibit = useInhibitStatus();
  const preferences = usePreferences();
  const [deviceOnly, setDeviceOnlyState] = useState(() => deviceOnlyChoice ?? Boolean(deviceOverride));
  const setDeviceOnly = (next: boolean) => {
    deviceOnlyChoice = next;
    setDeviceOnlyState(next);
  };

  const settings = device.settings;
  const launchAtLogin = settings?.launchAtLogin ?? false;

  const patchSettings = (saved: LocalSettings | null, fallback: Partial<LocalSettings>) => {
    client.setQueryData<LocalSettings | null>(qk.desktopSettings, (current) =>
      current ? { ...current, ...(saved ? { launchAtLogin: saved.launchAtLogin, startMinimized: saved.startMinimized } : fallback) } : current,
    );
  };

  const languages = localePickerEntries(locale).map((entry) => ({
    value: entry.meta.code,
    label: entry.meta.label,
    detail: entry.reason ?? `${entry.meta.englishLabel} · ${statusLabel(entry.meta)}`,
    disabled: entry.disabled,
    reason: entry.reason ?? undefined,
  }));

  const resolveConflict = async () => {
    const pick = await choose<"device" | "server">({
      title: t("Settings sync"),
      message: t("Another device changed these settings first. Choose which copy to keep."),
      options: [
        { value: "device", label: t("Keep this device") },
        { value: "server", label: t("Use the server") },
      ],
    });
    if (pick) await attempt(api, t("Sync failed"), () => preferences.resolveConflict(pick));
  };

  const editExitShortcut = async () => {
    const next = await keyboard({
      title: t("Exit shortcut"),
      value: settings?.consoleExitShortcut ?? "f12",
      placeholder: "f12",
      maxLength: 32,
    });
    if (next === null) return;
    device.save({ consoleExitShortcut: next.trim().toLowerCase() || "f12" });
  };

  const editDeviceName = async () => {
    const next = await keyboard({
      title: t("Device name"),
      value: settings?.deviceName ?? "",
      placeholder: t("Gaming PC"),
      maxLength: 48,
    });
    if (next === null) return;
    device.save({ deviceName: next.trim() || null });
  };

  const signedOut = !user;
  const syncReason = signedOut ? t("Sign in to sync these settings with your account.") : undefined;

  return (
    <>
      <Section title={t("Language")}>
        <ChoiceRow
          label={t("Language")}
          detail={t("Changes apply immediately.")}
          value={locale}
          options={languages}
          data-testid="settings-language"
          onChange={(code) => {
            resumeRowsAfterRemount();
            void attempt(api, t("Could not save the language"), () =>
              signedOut || deviceOnly ? setLocale(code) : updateLocale(code),
            );
          }}
        />
        <InfoRow label={t("Effective language")} detail={t("Where the language on screen comes from.")} value={localeSourceLabel(source)} />
        {user && (
          <ToggleRow
            label={t("Only this device")}
            detail={t("On keeps the next language change on this device. Off saves it to your account, for every device.")}
            checked={deviceOnly}
            onChange={setDeviceOnly}
          />
        )}
        {user && deviceOverride && (
          <Row
            label={t("Use account default")}
            detail={t("Drops the language chosen for this device.")}
            onPress={() =>
              void attempt(api, t("Could not save the language"), async () => {
                await clearDeviceOverride();
                setDeviceOnly(false);
              })
            }
          />
        )}
      </Section>

      <Section title={t("Startup")}>
        <ToggleRow
          label={t("Open Ludex in Console mode")}
          detail={t("This device starts on the Console instead of the desktop home.")}
          checked={consoleShell}
          onChange={setConsoleShellEnabled}
          data-testid="settings-console-shell"
        />
        <ToggleRow
          label={t("Launch at login")}
          detail={t("Start Ludex when you sign in to this computer. Off by default.")}
          checked={launchAtLogin}
          disabled={Boolean(device.reason)}
          reason={device.reason}
          onChange={(next) => {
            patchSettings(null, { launchAtLogin: next, ...(next ? {} : { startMinimized: false }) });
            void attempt(api, t("Could not change the login entry"), async () => {
              patchSettings(await installBridge.setLaunchAtLogin(next), {});
            }).then((ok) => {
              if (!ok) void client.invalidateQueries({ queryKey: qk.desktopSettings });
            });
          }}
        />
        <ToggleRow
          label={t("Start minimized to tray")}
          detail={t("A login start stays in the tray instead of opening the window.")}
          checked={settings?.startMinimized ?? false}
          disabled={Boolean(device.reason) || !launchAtLogin}
          reason={device.reason ?? t("Turn on “Launch at login” to use this. Opening Ludex yourself always shows the window.")}
          onChange={(next) => {
            patchSettings(null, { startMinimized: next });
            void attempt(api, t("Could not save the startup setting"), async () => {
              patchSettings(await installBridge.saveStartMinimized(next), {});
            }).then((ok) => {
              if (!ok) void client.invalidateQueries({ queryKey: qk.desktopSettings });
            });
          }}
        />
        <BootIntoConsoleRow />
      </Section>

      <Section title={t("This device")}>
        <ToggleRow
          label={t("Close to tray")}
          detail={t("Closing the desktop window keeps Ludex running in the tray, so downloads continue.")}
          checked={settings?.closeToTray ?? false}
          disabled={Boolean(device.reason)}
          reason={device.reason}
          onChange={(closeToTray) => device.save({ closeToTray })}
        />
        <ToggleRow
          label={t("Discord Rich Presence")}
          detail={t("Show the running game, its cover and the elapsed time on your Discord profile.")}
          checked={settings?.discordPresence ?? false}
          disabled={Boolean(device.reason)}
          reason={device.reason}
          onChange={(discordPresence) => device.save({ discordPresence })}
        />
        <Row
          kind="nav"
          data-verb="edit"
          label={t("Device name")}
          detail={t("Shown on the phone for remote installs. Empty uses the computer name.")}
          value={settings?.deviceName?.trim() || t("Computer name")}
          disabled={Boolean(device.reason)}
          reason={device.reason}
          onPress={() => void editDeviceName()}
        />
      </Section>

      <Section title={t("Console session")} description={t("How the Console app that Ludex publishes for streaming starts and quits.")}>
        <ToggleRow
          label={t("Fullscreen Console app")}
          detail={t("Off opens the Console in a window, which is useful when testing on a desktop.")}
          checked={settings?.consoleFullscreen ?? true}
          disabled={Boolean(device.reason)}
          reason={device.reason}
          onChange={(consoleFullscreen) => device.save({ consoleFullscreen })}
        />
        <Row
          kind="nav"
          data-verb="edit"
          label={t("Exit shortcut")}
          detail={t("Key combination that quits the Console app back to the desktop, for example f12 or ctrl+shift+q.")}
          value={(settings?.consoleExitShortcut || "f12").toUpperCase()}
          disabled={Boolean(device.reason)}
          reason={device.reason}
          onPress={() => void editExitShortcut()}
        />
      </Section>

      <Section title={t("Keep the machine awake")}>
        <PresetRow
          label={t("Stay awake after activity")}
          detail={t("How long sleep stays blocked once the last download, game or stream ends.")}
          values={KEEP_AWAKE_MINUTES}
          value={settings?.keepAwakeAfterMinutes ?? 5}
          format={(minutes) => (minutes === 0 ? t("Off") : `${minutes} ${t("min")}`)}
          disabled={Boolean(device.reason)}
          reason={device.reason}
          onChange={(keepAwakeAfterMinutes) => device.save({ keepAwakeAfterMinutes })}
        />
        <InfoRow
          label={t("Right now")}
          detail={
            !isNative()
              ? t("The suspend inhibitor lives on the desktop app. A browser build leaves the machine's power settings alone.")
              : inhibit.data && !inhibit.data.supported
                ? t("Suspend inhibition needs Linux with systemd-inhibit. This machine keeps its own power settings.")
                : [keepAwakeSentence(inhibit.data) ?? t("Nothing is holding the machine awake."), keepAwakeLabels(inhibit.data)]
                    .filter(Boolean)
                    .join(" · ")
          }
        />
      </Section>

      <Section
        title={t("Settings sync")}
        description={t("Theme, language, Console mode and update preferences follow your account. Install paths, bandwidth, streaming paths and tokens stay on this device.")}
      >
        <InfoRow
          label={t("Status")}
          detail={
            preferences.lastSyncedAt
              ? `${t("Last synced")} ${formatDate(preferences.lastSyncedAt)}`
              : preferences.status === "offline"
                ? t("Changes are queued on this device and sync when the connection returns.")
                : undefined
          }
          value={syncLabel(preferences.status)}
        />
        {preferences.status === "conflict" && (
          <Row
            kind="nav"
            data-verb="open"
            label={t("Resolve the conflict")}
            detail={t("Another device changed these settings first. Choose which copy to keep.")}
            onPress={() => void resolveConflict()}
          />
        )}
        <Row
          label={t("Use this device's settings")}
          detail={t("Uploads the choices made on this device as your account's settings.")}
          disabled={signedOut || preferences.status === "conflict"}
          reason={syncReason ?? t("Resolve the conflict first.")}
          onPress={() =>
            void attempt(api, t("Sync failed"), () => preferences.useDeviceSettings()).then((ok) => {
              if (ok) toast({ title: t("Synced"), tone: "success" });
            })
          }
        />
        <Row
          tone="danger"
          label={t("Reset to server")}
          detail={t("Removes the account copy and restores the defaults everywhere.")}
          disabled={signedOut || preferences.status === "conflict"}
          reason={syncReason ?? t("Resolve the conflict first.")}
          onPress={() =>
            void confirm({
              title: t("Reset to server"),
              message: t("Reset removes the account copy and restores the defaults everywhere. This device keeps its paths, window and network settings."),
              confirmLabel: t("Reset"),
              danger: true,
            }).then((accepted) => {
              if (accepted) void attempt(api, t("Sync failed"), () => preferences.resetToServer());
            })
          }
        />
      </Section>
    </>
  );
}

/**
 * Boot straight into the Console (Linux desktop): the display manager logs
 * the user in and starts the console session. The desktop shows a dry-run
 * before it writes anything; here the same plan is the confirmation's body.
 */
function BootIntoConsoleRow() {
  const api = useConsole();
  const client = useQueryClient();
  const key = ["console-session-status"] as const;
  const query = useQuery({
    queryKey: key,
    queryFn: () => native.consoleSessionStatus(),
    enabled: isNative(),
    staleTime: 30_000,
    retry: false,
  });
  const status: ConsoleSessionStatus | null = query.data ?? null;
  const [busy, setBusy] = useState(false);

  const reason = (() => {
    if (!isNative()) return t("The boot-into-console switch is available in the Ludex desktop app on Linux.");
    if (!status) return query.isError ? t("The console session status is unavailable.") : t("Reading the display manager…");
    if (busy) return t("Working…");
    if (canToggle(status)) return undefined;
    const explained = toggleExplanation(status);
    if (explained.kind === "polkit") return t("Changing display manager configuration needs `pkexec` (polkit). Install polkit to enable this switch.");
    if (explained.kind === "unsupported" || explained.kind === "refusal") return explained.reason;
    return status.message;
  })();

  const toggle = async (enable: boolean) => {
    setBusy(true);
    try {
      const plan = await native.consoleSessionPlan({ enable });
      const counts = planCounts(plan);
      const accepted = await api.confirm({
        title: enable ? t("Enable boot into console mode") : t("Disable boot into console mode"),
        message: [
          plan.message,
          t("{writes} write(s), {restores} restore(s), {removes} removal(s), {backups} backup(s)", { ...counts }),
          plan.commands.length > 0 ? t("Commands run with administrator rights") : null,
          ...plan.warnings,
        ]
          .filter(Boolean)
          .join(" · "),
        confirmLabel: enable ? t("Enable") : t("Disable"),
      });
      if (!accepted) return;
      const next = await native.consoleSessionApply({ enable: plan.enable, confirm: true });
      client.setQueryData(key, next);
    } finally {
      setBusy(false);
    }
  };

  const explained = status ? toggleExplanation(status) : null;
  return (
    <ToggleRow
      label={t("Boot straight into console mode")}
      detail={
        explained?.kind === "enabled"
          ? t("Enabled through {manager}. This computer logs in and opens the Console on its own.", { manager: explained.manager })
          : explained?.kind === "ready"
            ? t("{manager} logs this user in and starts the Console. Every file is backed up first.", { manager: explained.manager })
            : t("Turns this computer into a console: it starts on Ludex.")
      }
      checked={status?.enabled ?? false}
      disabled={Boolean(reason)}
      reason={reason ?? desktopOnlyReason()}
      onChange={(next) => void attempt(api, t("Not available"), () => toggle(next))}
    />
  );
}

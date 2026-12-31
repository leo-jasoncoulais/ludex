import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, LogOut, MonitorOff, Power, RefreshCw, Server, Smartphone, Trash2 } from "lucide-react";
import { useUpdater } from "@/components/updates/update-provider";
import { api as server } from "@/lib/api";
import { formatBytes, formatDate } from "@/lib/format";
import { errorMessage } from "@/lib/http";
import { t, tn } from "@/lib/i18n";
import { isNative, native } from "@/lib/native";
import { qk } from "@/lib/query-keys";
import { activateServer, listServers } from "@/lib/servers";
import type { UpdateStatus } from "@/lib/types";
import { updateAffordance, updateCommand } from "@/lib/updates";
import { useAuth } from "@/state/auth";
import { usePreferences } from "@/state/preferences";
import { useConsole } from "../../core/context";
import { serverAddressLabel } from "../../shell/gates";
import { ChoiceRow, Row, Section, ToggleRow } from "../../ui/controls";
import { InfoRow, attempt } from "./parts";
import { useDeviceSettings } from "./use-device-settings";

/* --------------------------------------------------------------------------
   System: what is running, how it is kept up to date, the server and account
   behind it, and the ways out.
   -------------------------------------------------------------------------- */

const DESKTOP_UPDATES = () =>
  t("App updates need the desktop app. A browser always runs the version its server serves.");

function updateState(status: UpdateStatus | null, checking: boolean, installing: boolean): string {
  if (installing) return t("Installing…");
  if (checking) return t("Checking…");
  if (!status) return "—";
  if (status.available) return t("Version {version} available", { version: status.available.version });
  return status.lastCheckedAt ? t("Up to date") : t("Not checked yet");
}

export function SystemSection() {
  const api = useConsole();
  const { confirm, choose, keyboard, toast, cue, session, openPower } = api;
  const { user, setup, serverMode, signOut, retryBoot } = useAuth();
  const updater = useUpdater();
  const preferences = usePreferences();
  const device = useDeviceSettings();
  const client = useQueryClient();
  const desktop = isNative();
  const [pairing, setPairing] = useState(false);
  const [switching, setSwitching] = useState(false);

  const status = updater.status;
  const version = status?.currentVersion || setup?.version || __APP_VERSION__;

  /* --------------------------------- updates ------------------------------- */

  const check = async () => {
    const result = await updater.check(true);
    if (!result) return;
    if (result.available) toast({ title: t("Version {version} available", { version: result.available.version }) });
    else toast({ title: t("Ludex is up to date"), tone: "success" });
  };

  const command = updateCommand(status?.install);
  const selfInstall = updateAffordance(status) === "button";
  const waitingRestart = updater.installed !== null && !updater.installed.restarted;

  const install = async () => {
    if (!status?.available) return;
    const accepted = await confirm({
      title: t("Install version {version}?", { version: status.available.version }),
      message: [
        status.available.sizeBytes ? formatBytes(status.available.sizeBytes) : null,
        t("Ludex restarts when the update is in place. Downloads pick up where they stopped."),
      ]
        .filter(Boolean)
        .join(" · "),
      confirmLabel: t("Install"),
    });
    if (accepted) await attempt(api, t("Could not install the update"), () => updater.install());
  };

  const progress = updater.progress?.percent;

  /* --------------------------------- server -------------------------------- */

  const servers = useQuery({ queryKey: qk.servers, queryFn: listServers, staleTime: 30_000 }).data;
  const others = (servers?.servers ?? []).filter((profile) => !profile.active);

  const switchServer = async () => {
    const id = await choose<string>({
      title: t("Switch server"),
      message: t("The Console signs in to the server you pick, with the account saved for it."),
      options: others.map((profile) => ({
        value: profile.id,
        label: profile.label,
        detail: [profile.url, profile.username, profile.hasToken ? null : t("Sign-in needed")].filter(Boolean).join(" · "),
      })),
    });
    if (!id) return;
    setSwitching(true);
    try {
      const result = await activateServer(id);
      client.clear();
      retryBoot();
      if (result.message) toast({ title: t("Server changed"), description: result.message });
    } catch (cause) {
      cue("error");
      toast({ title: t("Could not switch server"), description: errorMessage(cause), tone: "danger" });
    } finally {
      setSwitching(false);
    }
  };

  const pair = async () => {
    const typed = await keyboard({
      title: t("Pairing code"),
      placeholder: "ABC234",
      maxLength: 6,
      submitLabel: t("Pair device"),
    });
    const code = typed?.trim().toUpperCase();
    if (!code) return;
    setPairing(true);
    try {
      await server.approveDevicePairing(code);
      toast({ title: t("Device paired"), description: t("It is signing in as you now."), tone: "success" });
    } catch (cause) {
      cue("error");
      toast({ title: t("Could not pair the device"), description: errorMessage(cause), tone: "danger" });
    } finally {
      setPairing(false);
    }
  };

  /* ------------------------------- diagnostics ----------------------------- */

  const diagnostics = useQuery({
    queryKey: qk.diagnostics.status,
    queryFn: () => native.diagnosticsStatus(),
    enabled: desktop,
    staleTime: 30_000,
    retry: false,
  });
  const reports = diagnostics.data?.reports.length ?? 0;
  const diagnosticsReason = !desktop
    ? t("Crash reports are captured by the Ludex desktop app. A browser keeps none and sends none.")
    : diagnostics.data
      ? undefined
      : t("Reading the diagnostics setting…");

  const setDiagnostics = (enabled: boolean) =>
    void attempt(api, t("Could not change the diagnostics setting"), async () => {
      client.setQueryData(qk.diagnostics.status, await native.setDiagnosticsEnabled(enabled));
      toast({
        title: enabled ? t("Anonymous diagnostics enabled") : t("Anonymous diagnostics disabled"),
        description: enabled
          ? t("Nothing is sent until you review a report and press Send.")
          : t("Local reports and the install id were deleted."),
      });
    });

  const deleteReports = async () => {
    const accepted = await confirm({
      title: t("Delete local reports"),
      message: tn(reports, "1 report stored on this device is deleted.", "{count} reports stored on this device are deleted."),
      confirmLabel: t("Delete"),
      danger: true,
    });
    if (!accepted) return;
    await attempt(api, t("Could not delete local reports"), async () => {
      await native.diagnosticsDeleteReports();
      await client.invalidateQueries({ queryKey: qk.diagnostics.status });
      toast({ title: t("Local reports deleted"), tone: "success" });
    });
  };

  /* ---------------------------------- exits -------------------------------- */

  const leave = async () => {
    const accepted = await confirm({
      title: t("Exit Console mode"),
      message: session.consoleActive
        ? t("Ludex closes and this computer returns to its desktop.")
        : t("Ludex goes back to its desktop interface. Downloads keep running."),
      confirmLabel: t("Exit"),
    });
    if (accepted) session.exit();
  };

  const logOut = async () => {
    const accepted = await confirm({
      title: t("Sign out?"),
      message: t("This device forgets your session. Games installed here stay installed."),
      confirmLabel: t("Sign out"),
      danger: true,
    });
    if (accepted) await attempt(api, t("Could not sign out"), () => signOut());
  };

  return (
    <>
      <Section title={t("About")}>
        <InfoRow label="Ludex" detail={t("The version running on this device.")} value={version} data-testid="settings-version" />
        <InfoRow
          icon={<Server aria-hidden="true" />}
          label={setup?.serverName || t("Server")}
          detail={[
            serverAddressLabel(),
            serverMode === "local" ? t("Runs on this computer") : null,
            setup?.version ? t("Version {version}", { version: setup.version }) : null,
          ]
            .filter(Boolean)
            .join(" · ")}
          value={session.online ? t("Online") : t("Offline")}
          data-testid="settings-server"
        />
        <InfoRow
          label={t("Account")}
          detail={user ? (user.role === "admin" ? t("Administrator") : t("Member")) : undefined}
          value={user?.username ?? t("Not signed in")}
        />
      </Section>

      <Section title={t("Updates")}>
        <Row
          icon={<RefreshCw aria-hidden="true" />}
          label={t("Check for updates")}
          detail={
            updater.error ??
            (status?.lastCheckedAt ? `${t("Last check")} ${formatDate(status.lastCheckedAt)}` : desktop ? t("Looks for a newer Ludex.") : undefined)
          }
          value={desktop ? updateState(status, updater.checking, updater.installing) : undefined}
          disabled={!desktop || updater.checking || updater.installing}
          reason={!desktop ? DESKTOP_UPDATES() : updater.installing ? t("An update is being installed.") : t("Already checking.")}
          onPress={() => void check()}
          data-testid="settings-update-check"
        />
        {waitingRestart ? (
          <Row
            icon={<RefreshCw aria-hidden="true" />}
            label={t("Restart to finish the update")}
            detail={t("Version {version} is installed and starts with the next launch.", { version: updater.installed?.version ?? "" })}
            onPress={() => updater.restart()}
          />
        ) : (
          status?.available && (
            <Row
              icon={<Download aria-hidden="true" />}
              label={t("Install version {version}", { version: status.available.version })}
              detail={
                updater.installing
                  ? progress !== null && progress !== undefined
                    ? t("Downloading, {percent}%", { percent: Math.round(progress) })
                    : t("Downloading…")
                  : selfInstall
                    ? t("Downloads the update and restarts Ludex.")
                    : t("This copy is managed by the system. Update it with: {command}", { command: command?.command ?? "—" })
              }
              disabled={!selfInstall || updater.installing}
              reason={
                updater.installing
                  ? t("An update is being installed.")
                  : t("This copy is managed by the system. Update it with: {command}", { command: command?.command ?? "—" })
              }
              onPress={() => void install()}
              data-testid="settings-update-install"
            />
          )
        )}
        <ChoiceRow
          label={t("Update channel")}
          detail={t("Early access gets new builds first, with rougher edges.")}
          value={status?.channel ?? device.settings?.updateChannel ?? "stable"}
          options={[
            { value: "stable" as const, label: t("Stable"), detail: t("Finished releases only.") },
            { value: "early" as const, label: t("Early access"), detail: t("Every build, as soon as it passes its tests.") },
          ]}
          disabled={!desktop}
          reason={DESKTOP_UPDATES()}
          onChange={(channel) => void attempt(api, t("Could not change the update channel"), () => updater.setChannel(channel))}
        />
        <ToggleRow
          label={t("Check when Ludex starts")}
          detail={t("Looks for a newer version each time the app opens.")}
          checked={device.settings?.checkUpdatesOnStartup ?? true}
          disabled={!desktop || Boolean(device.reason)}
          reason={!desktop ? DESKTOP_UPDATES() : device.reason}
          onChange={(checkUpdatesOnStartup) => device.save({ checkUpdatesOnStartup })}
        />
        <ChoiceRow
          label={t("When an update is ready")}
          detail={t("Follows your account, on every device.")}
          value={preferences.preferences.updates.prompt}
          options={[
            { value: "always" as const, label: t("Ask at launch"), detail: t("Offers the update when Ludex opens.") },
            { value: "notify" as const, label: t("Only show a badge"), detail: t("No question; the update waits here.") },
            { value: "off" as const, label: t("Say nothing"), detail: t("You check for updates yourself.") },
          ]}
          onChange={(prompt) => preferences.update({ updates: { prompt } })}
          data-testid="settings-update-prompt"
        />
        <ChoiceRow
          label={t("Update notifications")}
          detail={t("Where a new version is announced.")}
          value={preferences.preferences.updates.notifications}
          options={[
            { value: "app-and-os" as const, label: t("In Ludex and on the system") },
            { value: "app" as const, label: t("In Ludex only") },
            { value: "off" as const, label: t("Off") },
          ]}
          onChange={(notifications) => preferences.update({ updates: { notifications } })}
        />
      </Section>

      <Section title={t("Server and account")}>
        <Row
          kind="nav"
          data-verb="open"
          icon={<Server aria-hidden="true" />}
          label={t("Switch server")}
          detail={t("Another Ludex server saved on this device.")}
          value={servers?.servers.find((profile) => profile.active)?.label ?? setup?.serverName ?? undefined}
          disabled={others.length === 0 || switching}
          reason={switching ? t("Switching…") : t("No other server is saved on this device.")}
          onPress={() => void switchServer()}
          data-testid="settings-switch-server"
        />
        <Row
          kind="nav"
          data-verb="edit"
          icon={<Smartphone aria-hidden="true" />}
          label={t("Pair another device")}
          detail={t("Type the code another console shows on its sign-in screen to sign it in as you.")}
          disabled={!user || pairing}
          reason={pairing ? t("Pairing…") : t("Sign in first.")}
          onPress={() => void pair()}
          data-testid="settings-pair"
        />
        <Row
          tone="danger"
          icon={<LogOut aria-hidden="true" />}
          label={t("Sign out")}
          detail={user ? t("Signed in as {name}", { name: user.username }) : undefined}
          disabled={!user}
          reason={t("Not signed in")}
          onPress={() => void logOut()}
          data-testid="settings-sign-out"
        />
      </Section>

      <Section title={t("Diagnostics")}>
        <ToggleRow
          label={t("Share anonymous diagnostics and crash reports")}
          detail={t("Off by default. Nothing is sent automatically: a report leaves this device only when you send it from the desktop app.")}
          checked={diagnostics.data?.enabled ?? false}
          disabled={Boolean(diagnosticsReason)}
          reason={diagnosticsReason}
          onChange={setDiagnostics}
        />
        <Row
          icon={<Trash2 aria-hidden="true" />}
          label={t("Delete local reports")}
          detail={t("Crashes and failed commands kept on this device, 20 at most.")}
          value={desktop && diagnostics.data ? tn(reports, "1 report", "{count} reports") : undefined}
          disabled={Boolean(diagnosticsReason) || reports === 0}
          reason={diagnosticsReason ?? t("No report is stored on this device.")}
          onPress={() => void deleteReports()}
        />
      </Section>

      <Section title={t("Power")}>
        <Row
          kind="nav"
          data-verb="open"
          icon={<Power aria-hidden="true" />}
          label={t("Open power menu")}
          detail={t("Sleep, restart, quit Ludex or sign out.")}
          onPress={openPower}
          data-testid="settings-power"
        />
        <Row
          icon={<MonitorOff aria-hidden="true" />}
          label={t("Exit Console mode")}
          detail={
            session.consoleActive
              ? t("Closes Ludex and returns to this computer's desktop.")
              : t("Back to the Ludex desktop interface.")
          }
          onPress={() => void leave()}
          data-testid="settings-exit"
        />
      </Section>
    </>
  );
}

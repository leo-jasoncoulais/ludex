import { KeyRound } from "lucide-react";
import { kibToMbps, mbpsToKib } from "@/lib/format";
import { t, tn } from "@/lib/i18n";
import { consolePathFor } from "@/lib/console/routes";
import type { DownloadPolicy } from "@/lib/types";
import { useConsole } from "../../core/context";
import { DEFAULT_SPEED_LIMIT_MBPS, SPEED_LIMIT_PRESETS, parseSecretList, parseSpeedLimit, parseWholeNumber, roundMbps } from "../../data/settings-model";
import { ChoiceRow, Row, Section, ToggleRow } from "../../ui/controls";
import { PresetRow } from "./parts";
import { useDeviceSettings } from "./use-device-settings";

/* --------------------------------------------------------------------------
   Downloads: every transfer setting of the device file, with the keys and the
   bounds the desktop Downloads page uses. The desktop hides half of them
   behind "advanced"; here they are simply further down the list.
   -------------------------------------------------------------------------- */

const STALL_SECONDS = [5, 10, 15, 30, 45, 60, 120, 300, 600] as const;
const RETRY_HOURS = [0, 1, 2, 4, 8, 12, 24, 48, 72, 168] as const;
const SHADER_SECONDS = [30, 60, 120, 180, 300, 450, 600, 900] as const;
const CACHE_GB = [1, 5, 10, 20, 50, 100, 200, 500, 1000] as const;
const INSTALLER_SECONDS = [30, 60, 120, 300, 600, 900, 1800, 3600] as const;
const PARALLEL = [1, 2] as const;

/** The cap to return to when the limit is switched back on. */
let lastSpeedLimit: number = DEFAULT_SPEED_LIMIT_MBPS;

function seconds(value: number): string {
  if (value >= 60 && value % 60 === 0) return tn(value / 60, "1 minute", "{count} minutes");
  return tn(value, "1 second", "{count} seconds");
}

function policyAbout(policy: DownloadPolicy): string {
  switch (policy) {
    case "automatic":
      return t("The fastest path the server offers for each version.");
    case "stream":
      return t("Files are written as they arrive; the archive never touches the disk.");
    case "classic":
      return t("Downloads the archive, checks it, then unpacks it. Works everywhere.");
  }
}

export function DownloadsSection() {
  const { nav, keyboard, choose, confirm, toast, cue } = useConsole();
  const device = useDeviceSettings();
  const settings = device.settings;
  const blocked = Boolean(device.reason);
  const reason = device.reason;

  const limit = roundMbps(kibToMbps(settings?.bandwidthLimitKib ?? 0));
  const limited = limit > 0;
  if (limited) lastSpeedLimit = limit;
  const setLimit = (mbps: number) => device.save({ bandwidthLimitKib: mbpsToKib(mbps) });

  const typeLimit = async () => {
    const typed = await keyboard({
      title: t("Speed limit in Mb/s"),
      value: limited ? String(limit) : "",
      kind: "number",
      maxLength: 6,
    });
    if (typed === null) return;
    const mbps = parseSpeedLimit(typed);
    if (mbps === null) {
      cue("error");
      toast({ title: t("That is not a speed"), description: t("Type a number of megabits per second, like 25."), tone: "danger" });
      return;
    }
    setLimit(mbps);
  };

  const passwords = settings?.archivePasswords ?? [];
  const managePasswords = async () => {
    const action = await choose<"add" | "remove" | "clear">({
      title: t("Archive passwords"),
      message: t("Tried in order when an archive is encrypted."),
      options: [
        { value: "add", label: t("Add a password") },
        { value: "remove", label: t("Remove one"), disabled: passwords.length === 0, reason: t("No passwords saved.") },
        { value: "clear", label: t("Remove all"), disabled: passwords.length === 0, reason: t("No passwords saved.") },
      ],
    });
    if (action === "add") {
      const typed = await keyboard({ title: t("Archive password"), maxLength: 200 });
      if (typed === null) return;
      const next = parseSecretList([...passwords, typed].join("\n"));
      if (next.length !== passwords.length) device.save({ archivePasswords: next });
      return;
    }
    if (action === "remove") {
      const index = await choose<number>({
        title: t("Remove one"),
        options: passwords.map((password, position) => ({ value: position, label: password })),
      });
      if (index !== null) device.save({ archivePasswords: passwords.filter((_, position) => position !== index) });
      return;
    }
    if (action === "clear") {
      const accepted = await confirm({
        title: t("Remove all"),
        message: t("Encrypted archives will fail to unpack until a password is added again."),
        confirmLabel: t("Remove all"),
        danger: true,
      });
      if (accepted) device.save({ archivePasswords: [] });
    }
  };

  const typeInstallerTimeout = async () => {
    const typed = await keyboard({
      title: t("Installer timeout in seconds"),
      value: String(settings?.installerTimeoutSecs ?? 300),
      kind: "number",
      maxLength: 5,
    });
    if (typed === null) return;
    const value = parseWholeNumber(typed, 30, 86_400);
    if (value === null) {
      cue("error");
      toast({ title: t("Type a number of seconds, 30 or more."), tone: "danger" });
      return;
    }
    device.save({ installerTimeoutSecs: value });
  };

  const retryHours = Math.round((settings?.downloadRetryWindowSecs ?? 0) / 3600);
  const staging = settings?.downloadStaging ?? "installVolume";
  const cacheOn = settings?.serverFileCache ?? false;
  const shadersOn = settings?.shaderPrepAfterInstall ?? false;

  return (
    <>
      <Section title={t("Speed")}>
        <ToggleRow
          label={t("Limit download speed")}
          detail={t("Caps installs, repairs and stream installs, so the rest of the house keeps its connection.")}
          checked={limited}
          disabled={blocked}
          reason={reason}
          onChange={(next) => setLimit(next ? lastSpeedLimit : 0)}
          data-testid="settings-speed-limit"
        />
        <PresetRow
          label={t("Speed limit")}
          detail={t("In megabits per second.")}
          values={SPEED_LIMIT_PRESETS}
          value={limited ? limit : lastSpeedLimit}
          format={(mbps) => (limited ? t("{speed} Mb/s", { speed: mbps }) : t("Unlimited"))}
          disabled={blocked || !limited}
          reason={reason ?? t("The speed limit is off.")}
          onChange={setLimit}
          data-testid="settings-speed-value"
        />
        <Row
          kind="nav"
          data-verb="edit"
          label={t("Type a speed")}
          detail={t("For a limit between two steps.")}
          disabled={blocked}
          reason={reason}
          onPress={() => void typeLimit()}
        />
        <PresetRow
          label={t("Parallel downloads")}
          detail={t("One is usually enough: the next game already downloads while the current one unpacks.")}
          values={PARALLEL}
          value={settings?.downloadConcurrency ?? 1}
          format={(count) => tn(count, "1 at a time", "{count} at a time")}
          meter={false}
          disabled={blocked}
          reason={reason}
          onChange={(downloadConcurrency) => device.save({ downloadConcurrency })}
        />
      </Section>

      <Section title={t("After a download")}>
        <ToggleRow
          label={t("Keep downloaded archives")}
          detail={t("Off deletes the archive after a successful install, to save space.")}
          checked={settings?.keepArchives ?? false}
          disabled={blocked}
          reason={reason}
          onChange={(keepArchives) => device.save({ keepArchives })}
          data-testid="settings-keep-archives"
        />
        <ToggleRow
          label={t("Resume unfinished downloads on launch")}
          detail={t("Picks up where Ludex stopped. A paused or cancelled install stays as it is.")}
          checked={settings?.autoResumeDownloads ?? true}
          disabled={blocked}
          reason={reason}
          onChange={(autoResumeDownloads) => device.save({ autoResumeDownloads })}
        />
        <ToggleRow
          label={t("Prepare shaders after install")}
          detail={t("Runs a game once after it installs to fill its shader caches. A window may appear while it does.")}
          checked={shadersOn}
          disabled={blocked}
          reason={reason}
          onChange={(shaderPrepAfterInstall) => device.save({ shaderPrepAfterInstall })}
        />
        <PresetRow
          label={t("Shader preparation time")}
          detail={t("The longest one game may take.")}
          values={SHADER_SECONDS}
          value={settings?.shaderPrepBudgetSecs ?? 180}
          format={seconds}
          disabled={blocked || !shadersOn}
          reason={reason ?? t("Shader preparation is off.")}
          onChange={(shaderPrepBudgetSecs) => device.save({ shaderPrepBudgetSecs })}
        />
      </Section>

      <Section title={t("How games arrive")}>
        <ChoiceRow<DownloadPolicy>
          label={t("Download policy")}
          detail={t("How a version reaches this device.")}
          value={settings?.downloadPolicy ?? "automatic"}
          options={[
            { value: "automatic", label: t("Automatic (recommended)"), detail: policyAbout("automatic") },
            { value: "stream", label: t("Stream"), detail: policyAbout("stream") },
            { value: "classic", label: t("Classic archive"), detail: policyAbout("classic") },
          ]}
          disabled={blocked}
          reason={reason}
          onChange={(downloadPolicy) => device.save({ downloadPolicy })}
          data-testid="settings-download-policy"
        />
        <ToggleRow
          label={t("Stream installs from the server")}
          detail={t("ZIP archives are unpacked as they arrive and resume file by file after a drop.")}
          checked={settings?.streamInstall ?? true}
          disabled={blocked}
          reason={reason}
          onChange={(streamInstall) => device.save({ streamInstall })}
        />
        <ChoiceRow<"configured" | "installVolume">
          label={t("Download staging")}
          detail={t("Where the archive is written while it downloads.")}
          value={staging}
          options={[
            {
              value: "installVolume",
              label: t("Install drive (default)"),
              detail: t("Next to the game: faster to check and unpack, needs temporary space there."),
            },
            {
              value: "configured",
              label: t("Configured download folder"),
              detail: t("In the download folder, then unpacked into the install location."),
            },
          ]}
          disabled={blocked}
          reason={reason}
          onChange={(downloadStaging) => device.save({ downloadStaging, downloadStagingConfirmed: true })}
        />
        <ToggleRow
          label={t("Server file cache")}
          detail={t("In local mode, the built-in server unpacks an archive once and serves the files to installs.")}
          checked={cacheOn}
          disabled={blocked}
          reason={reason}
          onChange={(serverFileCache) => device.save({ serverFileCache })}
        />
        <PresetRow
          label={t("File cache size")}
          detail={t("The least recently used entries leave first when it is full.")}
          values={CACHE_GB}
          value={settings?.serverFileCacheBudgetGb ?? 50}
          format={(gb) => `${gb} ${t("GB")}`}
          disabled={blocked || !cacheOn}
          reason={reason ?? t("The file cache is off.")}
          onChange={(serverFileCacheBudgetGb) => device.save({ serverFileCacheBudgetGb })}
        />
      </Section>

      <Section title={t("When the connection drops")}>
        <PresetRow
          label={t("Connection recovery")}
          detail={t("A transfer silent for this long is cut and resumed from the last byte received.")}
          values={STALL_SECONDS}
          value={settings?.downloadStallTimeoutSecs ?? 30}
          format={seconds}
          disabled={blocked}
          reason={reason}
          onChange={(downloadStallTimeoutSecs) => device.save({ downloadStallTimeoutSecs })}
        />
        <PresetRow
          label={t("Automatic retries")}
          detail={t("How long a dropped download keeps trying before it stops.")}
          values={RETRY_HOURS}
          value={retryHours}
          format={(hours) => (hours === 0 ? t("Until Ludex closes") : tn(hours, "1 hour", "{count} hours"))}
          meter={false}
          disabled={blocked}
          reason={reason}
          onChange={(hours) => device.save({ downloadRetryWindowSecs: hours * 3600 })}
        />
      </Section>

      <Section title={t("Archives and installers")}>
        <Row
          kind="nav"
          data-verb="open"
          icon={<KeyRound aria-hidden="true" />}
          label={t("Archive passwords")}
          detail={t("Tried in order when an archive is encrypted.")}
          value={passwords.length === 0 ? t("None") : tn(passwords.length, "1 password", "{count} passwords")}
          disabled={blocked}
          reason={reason}
          onPress={() => void managePasswords()}
          data-testid="settings-archive-passwords"
        />
        <PresetRow
          label={t("Installer timeout")}
          detail={t("How long a silent installer may run before Ludex tries the next way.")}
          values={INSTALLER_SECONDS}
          value={settings?.installerTimeoutSecs ?? 300}
          format={seconds}
          disabled={blocked}
          reason={reason}
          onChange={(installerTimeoutSecs) => device.save({ installerTimeoutSecs })}
        />
        <Row
          kind="nav"
          data-verb="edit"
          label={t("Type a timeout")}
          detail={t("For a value between two steps, in seconds.")}
          disabled={blocked}
          reason={reason}
          onPress={() => void typeInstallerTimeout()}
        />
      </Section>

      <Section title={t("Elsewhere")}>
        <Row
          kind="nav"
          data-verb="open"
          label={t("Install and download folders")}
          detail={t("Where games and archives are written, in Library.")}
          onPress={() => nav.replace(consolePathFor("settings", { section: "library" }))}
          data-testid="settings-downloads-folders"
        />
        <Row
          kind="nav"
          data-verb="open"
          label={t("Open the downloads screen")}
          detail={t("The queue, what is running and what finished.")}
          onPress={() => nav.switchTab("downloads")}
        />
      </Section>
    </>
  );
}

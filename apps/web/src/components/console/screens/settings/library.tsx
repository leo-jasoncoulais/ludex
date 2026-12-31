import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { FolderPlus, HardDrive, RefreshCw } from "lucide-react";
import { api as server } from "@/lib/api";
import { formatBytes, formatDate } from "@/lib/format";
import { t, tn } from "@/lib/i18n";
import { installBridge } from "@/lib/install";
import { isNative, native } from "@/lib/native";
import { qk } from "@/lib/query-keys";
import type { InstallLocation, LocationKind, LocationStatus } from "@/lib/types";
import { useIsAdmin } from "@/state/auth";
import { useConsole } from "../../core/context";
import {
  defaultLocation,
  labelFromPath,
  storageUsage,
  withDefaultLocation,
  withLocation,
  withoutLocation,
} from "../../data/settings-model";
import { ChoiceRow, Meter, Row, Section } from "../../ui/controls";
import { InfoRow, attempt } from "./parts";
import { useDeviceSettings } from "./use-device-settings";

/* --------------------------------------------------------------------------
   Library: where games live on this device, and the server scan that finds
   new ones.

   Folders are the device's `locations` list, the same one the desktop
   Storage panel edits. Adding one never needs a mouse: the drives the desktop
   app detects are offered first, and any other folder can be typed.
   -------------------------------------------------------------------------- */

function kindLabel(kind: LocationKind): string {
  return kind === "install" ? t("Install") : kind === "download" ? t("Download") : t("Scratch");
}

function kindAbout(kind: LocationKind): string {
  return kind === "install"
    ? t("Games are installed here.")
    : kind === "download"
      ? t("Downloads wait here until they are installed.")
      : t("Temporary files while a game is unpacked.");
}

interface Volume {
  free: number | null;
  total: number | null;
  /** A problem worth a word: missing, read-only, offline. */
  note: string | null;
}

/** Free and total space per folder: the desktop's own probe, or the disk usage of the path. */
function useVolumes(locations: readonly InstallLocation[], available: boolean): (Volume | null)[] {
  const desktop = isNative();
  const statuses = useQuery({
    queryKey: qk.desktopLocations,
    queryFn: () => native.listLocations(),
    enabled: desktop,
    staleTime: 15_000,
  }).data;
  const usage = useQueries({
    queries: locations.map((location) => ({
      queryKey: ["console-settings-disk", location.path] as const,
      queryFn: () => installBridge.diskUsage(location.path),
      enabled: available && !desktop,
      staleTime: 30_000,
      retry: false,
    })),
  });

  return locations.map((location, index) => {
    if (desktop) {
      const status: LocationStatus | undefined =
        statuses?.find((item) => item.id && item.id === location.id) ??
        statuses?.find((item) => item.path === location.path && item.kind === location.kind);
      if (!status) return null;
      return {
        free: status.freeBytes,
        total: status.totalBytes,
        note: status.offline ? t("Offline") : !status.exists ? t("Missing") : !status.writable ? t("Read-only") : null,
      };
    }
    const data = usage[index]?.data;
    return data ? { free: data.freeBytes, total: data.totalBytes, note: null } : null;
  });
}

function spaceLine(volume: Volume | null): string | null {
  if (!volume) return null;
  if (volume.note) return volume.note;
  if (volume.free === null) return null;
  return volume.total
    ? t("{free} free of {total}", { free: formatBytes(volume.free), total: formatBytes(volume.total) })
    : t("{free} free", { free: formatBytes(volume.free) });
}

export function LibrarySection() {
  const api = useConsole();
  const { choose, confirm, keyboard, toast, nav, cue } = api;
  const client = useQueryClient();
  const isAdmin = useIsAdmin();
  const device = useDeviceSettings();
  const locations = device.settings?.locations ?? [];
  const volumes = useVolumes(locations, device.available);

  /* ---------------------------------- scan --------------------------------- */

  const scan = useQuery({
    queryKey: qk.scan,
    queryFn: () => server.scanStatus(),
    enabled: isAdmin,
    refetchInterval: (query) => (query.state.data?.running ? 1500 : false),
    retry: false,
  });
  const status = scan.data ?? null;
  const running = status?.running ?? false;

  const startScan = async () => {
    const ok = await attempt(api, t("Could not start the scan"), () => server.startScan());
    if (!ok) return;
    toast({ title: t("Scan started"), description: t("New games appear in the Library as they are found.") });
    await client.invalidateQueries({ queryKey: qk.scan });
  };

  const scanDetail = !isAdmin
    ? t("Looks through the server's library folders for new, changed and removed games.")
    : running
      ? tn(status?.scanned ?? 0, "1 folder checked so far", "{count} folders checked so far")
      : status?.finishedAt
        ? [
            `${t("Last scan")} ${formatDate(status.finishedAt)}`,
            tn(status.added, "1 added", "{count} added"),
            tn(status.updated, "1 updated", "{count} updated"),
            tn(status.removed, "1 removed", "{count} removed"),
          ].join(" · ")
        : t("Looks through the server's library folders for new, changed and removed games.");

  /* -------------------------------- folders -------------------------------- */

  const saveLocations = (next: InstallLocation[]) =>
    device.save({ locations: next, installRootConfirmed: true }, [qk.desktopLocations]);

  const manage = async (index: number) => {
    const location = locations[index];
    if (!location) return;
    const lastInstall = location.kind === "install" && locations.filter((item) => item.kind === "install").length <= 1;
    const action = await choose<"default" | "remove">({
      title: location.label,
      message: location.path,
      options: [
        {
          value: "default",
          label: t("Make default"),
          detail: kindAbout(location.kind),
          disabled: location.default,
          reason: t("Already the default."),
        },
        {
          value: "remove",
          label: t("Remove from Ludex"),
          detail: t("The folder and the games in it stay on the disk."),
          disabled: lastInstall,
          reason: t("Ludex needs at least one install folder."),
        },
      ],
    });
    if (action === "default") {
      saveLocations(withDefaultLocation(locations, index));
      return;
    }
    if (action !== "remove") return;
    const accepted = await confirm({
      title: t("Remove “{name}”?", { name: location.label }),
      message: t("Ludex stops using {path}. Nothing is deleted from the disk.", { path: location.path }),
      confirmLabel: t("Remove"),
      danger: true,
    });
    if (!accepted) return;
    const result = withoutLocation(locations, index);
    if (result.ok) saveLocations(result.locations);
  };

  const add = async () => {
    const TYPE = "\u0000type";
    const BROWSE = "\u0000browse";
    const detected = isNative() ? await native.suggestStorageLocations() : null;
    const known = new Set(locations.map((location) => location.path));
    const drives = (detected?.suggestions ?? []).filter((item) => item.writable && !known.has(item.path));

    // Nothing to pick from: go straight to the keyboard.
    const pickFirst = drives.length > 0 || isNative();
    let path: string | null = !pickFirst ? TYPE : await choose<string>({
      title: t("Add a folder"),
      message: t("Pick a drive Ludex found, or type the folder's path."),
      options: [
        ...drives.map((drive) => ({
          value: drive.path,
          label: drive.label || drive.volume || drive.path,
          detail: [
            drive.path,
            drive.freeBytes !== null ? t("{free} free", { free: formatBytes(drive.freeBytes) }) : null,
            drive.recommended ? t("Recommended") : null,
          ]
            .filter(Boolean)
            .join(" · "),
        })),
        { value: TYPE, label: t("Type a path"), detail: t("With the on-screen keyboard.") },
        ...(isNative()
          ? [{ value: BROWSE, label: t("Browse…"), detail: t("Opens the system folder picker, which needs a mouse or a keyboard.") }]
          : []),
      ],
    });
    if (path === TYPE) {
      path = await keyboard({ title: t("Folder path"), placeholder: "/mnt/games/Ludex", maxLength: 400 });
    } else if (path === BROWSE) {
      path = await native.pickFolder(t("Add a folder"));
    }
    path = path?.trim() ?? null;
    if (!path) return;

    const kind = await choose<LocationKind>({
      title: t("What is this folder for?"),
      message: path,
      value: "install",
      options: (["install", "download", "temp"] as const).map((value) => ({
        value,
        label: kindLabel(value),
        detail: kindAbout(value),
      })),
    });
    if (!kind) return;

    const label = await keyboard({ title: t("Name this folder"), value: labelFromPath(path), maxLength: 40 });
    if (label === null) return;

    const result = withLocation(locations, { label: label.trim() || labelFromPath(path), path, kind });
    if (!result.ok) {
      cue("error");
      toast({
        title: result.reason === "duplicate" ? t("That folder is already in the list") : t("A folder needs a path and a name"),
        tone: "danger",
      });
      return;
    }
    saveLocations(result.locations);
    toast({ title: t("Folder added"), description: path, tone: "success" });
  };

  const installs = locations.filter((location) => location.kind === "install");
  const defaultInstall = defaultLocation(locations, "install");

  return (
    <>
      <Section title={t("Server library")}>
        <Row
          icon={<RefreshCw aria-hidden="true" />}
          label={running ? t("Scanning") : t("Scan now")}
          detail={scanDetail}
          value={isAdmin ? (running ? t("Running") : status ? t("Idle") : undefined) : undefined}
          disabled={!isAdmin || running}
          reason={!isAdmin ? t("Only an administrator can scan the library.") : t("A scan is already running.")}
          onPress={() => void startScan()}
          data-testid="settings-scan"
        />
        {isAdmin && status && status.errors.length > 0 && (
          <InfoRow
            label={tn(status.errors.length, "1 problem in the last scan", "{count} problems in the last scan")}
            detail={status.errors[0]}
          />
        )}
        <Row
          kind="nav"
          data-verb="open"
          label={t("Filter and order")}
          detail={t("The Library remembers its last filter and order. Change them there with Filter & sort.")}
          onPress={() => nav.switchTab("library")}
        />
      </Section>

      <Section
        title={t("Folders on this device")}
        description={device.available ? t("Where Ludex installs and downloads games. The default of each kind is used unless you choose another.") : undefined}
      >
        {!device.available && (
          <InfoRow
            icon={<HardDrive aria-hidden="true" />}
            label={t("No folders in the browser")}
            detail={t("Installing games needs the Ludex desktop app. This browser only streams and manages the library.")}
          />
        )}
        {locations.map((location, index) => {
          const volume = volumes[index] ?? null;
          const usage = storageUsage(volume?.free, volume?.total);
          return (
            <Row
              key={`${location.kind}:${location.path}`}
              kind="nav"
              data-verb="open"
              className="cx-settings-folder"
              icon={<HardDrive aria-hidden="true" />}
              label={location.label}
              detail={[kindLabel(location.kind), location.default ? t("Default") : null, location.path].filter(Boolean).join(" · ")}
              value={spaceLine(volume) ?? undefined}
              trailing={
                usage.used !== null ? (
                  <Meter
                    className="cx-settings-folder-meter"
                    size="sm"
                    value={usage.used}
                    tone={usage.tone === "danger" ? "danger" : usage.tone === "warn" ? "signal" : "muted"}
                  />
                ) : undefined
              }
              onPress={() => void manage(index)}
              data-testid={`settings-folder-${index}`}
            />
          );
        })}
        <Row
          icon={<FolderPlus aria-hidden="true" />}
          data-verb="add"
          label={t("Add a folder")}
          detail={t("A drive Ludex found, or a path you type.")}
          disabled={Boolean(device.reason)}
          reason={device.reason}
          onPress={() => void add()}
          data-testid="settings-folder-add"
        />
      </Section>

      <Section title={t("Installing")}>
        <ChoiceRow
          label={t("Default install location")}
          detail={t("New games go here unless you pick another folder when installing.")}
          value={defaultInstall?.path ?? ""}
          options={installs.map((location) => {
            const volume = volumes[locations.indexOf(location)] ?? null;
            return { value: location.path, label: location.label, detail: [location.path, spaceLine(volume)].filter(Boolean).join(" · ") };
          })}
          disabled={Boolean(device.reason) || installs.length === 0}
          reason={device.reason ?? t("Add an install folder first.")}
          onChange={(path) => {
            const index = locations.findIndex((location) => location.kind === "install" && location.path === path);
            if (index >= 0) saveLocations(withDefaultLocation(locations, index));
          }}
          data-testid="settings-default-install"
        />
      </Section>
    </>
  );
}

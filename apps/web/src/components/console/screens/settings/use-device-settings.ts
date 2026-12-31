import { useCallback } from "react";
import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { errorMessage } from "@/lib/http";
import { t } from "@/lib/i18n";
import { installBridge, installsAvailable } from "@/lib/install";
import { qk } from "@/lib/query-keys";
import type { LocalSettings } from "@/lib/types";
import { useConsole } from "../../core/context";

/* --------------------------------------------------------------------------
   The device settings file (`settings.json`), as the Console edits it.

   The desktop page edits a draft and saves it with a button. A console has no
   Save: a row applies the moment it is pressed. Every change is merged into
   the cached snapshot at once (the row shows the new value on the same frame)
   and written through the same bridge the desktop uses, one write at a time,
   so two quick presses can never save an older document over a newer one.
   Both modes read `qk.desktopSettings`, so they stay in step.
   -------------------------------------------------------------------------- */

export interface DeviceSettings {
  /** The settings file exists on this surface (desktop app, or the demo adapter). */
  available: boolean;
  settings: LocalSettings | null;
  pending: boolean;
  /** Why a device row cannot be used here; `undefined` when it can. */
  reason: string | undefined;
  /** Merge, show and persist. `also` names caches that depend on the change. */
  save: (patch: Partial<LocalSettings>, also?: readonly (readonly unknown[])[]) => void;
}

/** The sentence a device-only row gives in the browser build. */
export function desktopOnlyReason(): string {
  return t("Available in the desktop app.");
}

let writes: Promise<unknown> = Promise.resolve();
let generation = 0;

function write(client: QueryClient, patch: Partial<LocalSettings>, onError: (cause: unknown) => void, also: readonly (readonly unknown[])[]) {
  const current = client.getQueryData<LocalSettings | null>(qk.desktopSettings);
  if (!current) return;
  const mine = ++generation;
  client.setQueryData<LocalSettings | null>(qk.desktopSettings, { ...current, ...patch });
  writes = writes
    .catch(() => undefined)
    .then(() => {
      // Save the newest snapshot: it already holds every patch queued so far.
      const latest = client.getQueryData<LocalSettings | null>(qk.desktopSettings);
      return latest ? installBridge.saveSettings(latest) : null;
    })
    .then((saved) => {
      // The backend's answer wins only when no later press is still waiting.
      if (saved && mine === generation) client.setQueryData<LocalSettings | null>(qk.desktopSettings, saved);
      for (const key of also) void client.invalidateQueries({ queryKey: key });
    })
    .catch((cause: unknown) => {
      onError(cause);
      void client.invalidateQueries({ queryKey: qk.desktopSettings });
    });
}

export function useDeviceSettings(): DeviceSettings {
  const client = useQueryClient();
  const { toast, cue } = useConsole();
  const available = installsAvailable();
  const query = useQuery({
    queryKey: qk.desktopSettings,
    queryFn: () => installBridge.settings(),
    enabled: available,
    staleTime: 30_000,
  });
  const settings = query.data ?? null;

  const save = useCallback(
    (patch: Partial<LocalSettings>, also: readonly (readonly unknown[])[] = []) => {
      write(
        client,
        patch,
        (cause) => {
          cue("error");
          toast({ title: t("Could not save the settings"), description: errorMessage(cause), tone: "danger" });
        },
        also,
      );
    },
    [client, toast, cue],
  );

  return {
    available,
    settings,
    pending: available && query.isPending,
    reason: !available ? desktopOnlyReason() : settings ? undefined : t("Loading desktop settings…"),
    save,
  };
}

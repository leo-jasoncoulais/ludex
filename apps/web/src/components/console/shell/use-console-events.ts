import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { t, tn } from "@/lib/i18n";
import { isNative, native } from "@/lib/native";
import { qk } from "@/lib/query-keys";
import { useJobPhases } from "@/state/downloads";
import { useToast } from "@/state/toasts";

/**
 * Native events the Console must react to. The desktop shell has its own
 * wiring behind `AppShell`; the Console is a sibling shell, so a device that
 * boots straight into it would otherwise never refresh after a game exits or
 * claim an install queued from a phone.
 */
export function useConsoleNativeEvents(): void {
  const queryClient = useQueryClient();
  const { push } = useToast();

  useEffect(() => {
    if (!isNative()) return;
    let cancelled = false;
    const offs: Array<() => void> = [];
    const add = (pending: Promise<() => void>) => {
      void pending
        .then((off) => {
          if (cancelled) off();
          else offs.push(off);
        })
        .catch(() => undefined);
    };

    add(
      native.onGameExited(({ gameId, minutesPlayed, exitCode, immediateExit }) => {
        void queryClient.invalidateQueries({ queryKey: qk.installed });
        void queryClient.invalidateQueries({ queryKey: qk.recentGames.root });
        void queryClient.invalidateQueries({ queryKey: qk.playtime.forGame(gameId) });
        void queryClient.invalidateQueries({ queryKey: qk.gameSession.forGame(gameId) });
        void queryClient.invalidateQueries({ queryKey: qk.game.detail(gameId) });
        void queryClient.invalidateQueries({ queryKey: qk.games.root });
        if (immediateExit) {
          const code = exitCode !== null && exitCode !== undefined ? `0x${exitCode.toString(16).toUpperCase()}` : null;
          push({
            title: code ? t("The game exited immediately (code {code})", { code }) : t("The game exited immediately"),
            tone: "danger",
          });
        } else if (minutesPlayed > 0) {
          push({
            title: t("Session saved"),
            description: tn(minutesPlayed, "1 minute added to your playtime.", "{count} minutes added to your playtime."),
            tone: "success",
          });
        }
      }),
    );
    add(
      native.onLocalServerStatus(() => {
        void queryClient.invalidateQueries();
      }),
    );
    add(
      native.onGameRecovery(({ gameId, title }) => {
        void queryClient.invalidateQueries({ queryKey: qk.launchOptions(gameId) });
        push({
          title: t("Previous launch setup restored"),
          description: t(
            "{title} kept failing to start, so Ludex put back the last launch setup that worked. The next launch uses it.",
            { title },
          ),
        });
      }),
    );
    add(
      native.onInhibitStatus((status) => {
        queryClient.setQueryData(qk.inhibitStatus, status);
      }),
    );

    const syncRemote = () => {
      if (cancelled) return;
      void native
        .remoteInstallsSync()
        .then((result) => {
          if (cancelled || result.claimed.length === 0) return;
          void queryClient.invalidateQueries({ queryKey: qk.remoteInstalls });
          void queryClient.invalidateQueries({ queryKey: qk.installJobs });
          push({
            title: t("Remote install started"),
            description: tn(
              result.claimed.length,
              "1 install queued from your phone is now running on this PC.",
              "{count} installs queued from your phone are now running on this PC.",
            ),
            tone: "success",
          });
        })
        .catch(() => undefined);
    };
    const remoteDelay = window.setTimeout(syncRemote, 8_000);
    const remoteTimer = window.setInterval(syncRemote, 30_000);

    return () => {
      cancelled = true;
      window.clearTimeout(remoteDelay);
      window.clearInterval(remoteTimer);
      for (const off of offs) off();
    };
  }, [queryClient, push]);
}

/** Phase changes worth a sound, from the `jobId:phase|…` witness string. */
export function installCuesFor(
  previous: ReadonlyMap<string, string> | null,
  phases: string,
): { next: Map<string, string>; cues: Array<"installComplete" | "error"> } {
  const next = new Map<string, string>();
  const cues: Array<"installComplete" | "error"> = [];
  if (phases) {
    for (const entry of phases.split("|")) {
      const at = entry.lastIndexOf(":");
      if (at <= 0) continue;
      next.set(entry.slice(0, at), entry.slice(at + 1));
    }
  }
  // The first sighting is history, not news: a console that opens on three
  // finished installs stays silent.
  if (previous === null) return { next, cues };
  for (const [jobId, phase] of next) {
    const before = previous.get(jobId);
    if (phase === before) continue;
    if (phase === "done") cues.push("installComplete");
    else if (phase === "error" && before !== undefined) cues.push("error");
  }
  return { next, cues };
}

/**
 * The install that finishes while you are browsing gets its chime; the one
 * that fails gets the error cue. The toast is the downloads store's job.
 */
export function useInstallCues(play: (cue: "installComplete" | "error") => void): void {
  const phases = useJobPhases();
  const witness = useRef<Map<string, string> | null>(null);
  const playRef = useRef(play);
  playRef.current = play;
  useEffect(() => {
    const { next, cues } = installCuesFor(witness.current, phases);
    // An empty first reading is the store still loading, not a baseline.
    if (witness.current === null && next.size === 0) return;
    witness.current = next;
    for (const cue of cues) playRef.current(cue);
  }, [phases]);
}

/** Regaining the window only refetches once the shelves have had time to age. */
const REFRESH_ON_FOCUS_MS = 30_000;

/**
 * A console left on overnight must not show yesterday's library when the
 * player picks the pad up, or when a game hands the screen back.
 */
export function useLibraryRefreshOnReturn(): void {
  const queryClient = useQueryClient();
  useEffect(() => {
    let last = Date.now();
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - last < REFRESH_ON_FOCUS_MS) return;
      last = now;
      void queryClient.invalidateQueries({ queryKey: qk.games.root });
      void queryClient.invalidateQueries({ queryKey: qk.recentGames.root });
      void queryClient.invalidateQueries({ queryKey: qk.installed });
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [queryClient]);
}

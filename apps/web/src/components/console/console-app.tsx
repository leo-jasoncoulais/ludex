import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { isNative, native } from "@/lib/native";
import { useAuth } from "@/state/auth";
import "@/styles/console.css";
import "@/styles/console-library.css";
import "@/styles/console-game.css";
import "@/styles/console-activity.css";
import "@/styles/console-settings.css";
import { renderConsoleScreen } from "./screens";
import { ConsoleShell } from "./shell/console-shell";
import { BootGate, FirstRunGate, NeedsSetupGate, NoServerGate, OfflineGate, SignedOutGate, firstRunDone } from "./shell/gates";

/**
 * The lazy `/console/*` entry.
 *
 * A sibling of the desktop shell in the same SPA: `app.tsx` mounts it outside
 * the desktop `Gate`, so it owns its boot and sign-in screens and never shows
 * the desktop login. Providers stay global (one QueryClient, Auth, Settings,
 * I18n, downloads, input); everything visual is the Console's own.
 */

/**
 * The desktop sets the hash and emits `ui://navigate`, because a hash
 * assignment alone does not wake `HashRouter`. The floating overlay's
 * "Console mode" arrives the same way through `overlay://navigate`.
 */
function useNativeNavigation(): void {
  const navigate = useNavigate();
  useEffect(() => {
    if (!isNative()) return;
    let disposed = false;
    const offs: Array<() => void> = [];
    const add = (pending: Promise<() => void>) => {
      void pending
        .then((off) => {
          if (disposed) off();
          else offs.push(off);
        })
        .catch(() => undefined);
    };
    add(native.onNavigate((path) => navigate(path)));
    add(native.onOverlayNavigate((path) => navigate(path)));
    return () => {
      disposed = true;
      for (const off of offs) off();
    };
  }, [navigate]);
}

function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}

export function ConsoleApp() {
  const { ready, bootError, user, setup, retryBoot } = useAuth();
  const [firstDone, setFirstDone] = useState(firstRunDone);
  const online = useOnline();
  useNativeNavigation();

  if (!ready) return <BootGate />;
  if (bootError) return <NoServerGate message={bootError} />;
  if (setup?.needsSetup) return <NeedsSetupGate />;
  // A signed-in device boots into Home offline so installed games still play;
  // a cold signed-out one has nothing to show but the way back online.
  if (!online && !user) return <OfflineGate onRetry={retryBoot} />;
  if (!user) return <SignedOutGate />;
  if (!firstDone) return <FirstRunGate onDone={() => setFirstDone(true)} />;
  return <ConsoleShell renderScreen={renderConsoleScreen} />;
}

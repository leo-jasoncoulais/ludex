import { useEffect, useMemo, useState } from "react";
import { LogOut, Monitor, Moon, Power, RotateCcw, SquareX, UserRound } from "lucide-react";
import { errorMessage } from "@/lib/http";
import { t } from "@/lib/i18n";
import { isNative, native } from "@/lib/native";
import { needsPowerConfirm, powerActions, type PowerAction, type PowerActionId, type SleepAvailability } from "@/lib/console/power";
import { useAuth } from "@/state/auth";
import { useActiveCount } from "@/state/downloads";
import { useConsole } from "../core/context";
import { Row } from "../ui/controls";
import { Overlay } from "../ui/scope";

const ICONS: Record<PowerActionId, typeof Power> = {
  "end-session": LogOut,
  sleep: Moon,
  restart: RotateCcw,
  quit: Power,
  "sign-out": UserRound,
  "quit-game": SquareX,
  exit: Monitor,
};

function useSleepCapability(): SleepAvailability | null {
  const [sleep, setSleep] = useState<SleepAvailability | null>(null);
  useEffect(() => {
    if (!isNative()) return;
    let cancelled = false;
    void native
      .sleepCapability()
      .then((capability) => {
        if (!cancelled) setSleep(capability);
      })
      .catch(() => {
        /* keep the row enabled and report the real error on press */
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return sleep;
}

/**
 * The power menu: leave Console mode, quit Ludex, sleep, restart, sign out,
 * and close the running game. Anything that ends something asks first, and
 * the question opens on Cancel.
 */
export function PowerMenu({ onClose }: { onClose: () => void }) {
  const { session, confirm, toast, cue } = useConsole();
  const { user, signOut } = useAuth();
  const activeInstalls = useActiveCount();
  const sleep = useSleepCapability();
  const running = session.runningGame;

  const actions = useMemo(
    () =>
      powerActions({
        console: session.consoleActive,
        native: isNative(),
        gameTitle: running?.title ?? null,
        activeInstalls,
        sleep,
      }),
    [session.consoleActive, running?.title, activeInstalls, sleep],
  );

  const run = async (action: PowerAction) => {
    if (needsPowerConfirm(action.id)) {
      const accepted = await confirm({
        title: action.label,
        message: action.detail,
        confirmLabel: action.label,
        danger: action.tone === "danger",
      });
      if (!accepted) return;
    }
    cue("power");
    try {
      switch (action.id) {
        case "exit":
          onClose();
          session.exit();
          return;
        case "end-session":
          await native.exitConsole();
          return;
        case "sleep":
          await native.systemSleep({ confirmActiveInstalls: activeInstalls > 0 });
          onClose();
          return;
        case "restart":
          await native.restartApp();
          return;
        case "quit":
          try {
            await native.quitApp();
          } catch (cause) {
            // An older desktop without `quit_app` still ends a console session.
            if (!session.consoleActive) throw cause;
            await native.exitConsole();
          }
          return;
        case "sign-out":
          onClose();
          await signOut();
          return;
        case "quit-game":
          if (!running) return;
          await native.stopGame(running.sessionId);
          session.setRunningGame(null);
          onClose();
          return;
      }
    } catch (cause) {
      cue("error");
      toast({ title: t("Not available"), description: errorMessage(cause), tone: "danger" });
    }
  };

  return (
    <Overlay id="power" variant="sheet" title={t("Power")} onClose={onClose}>
      {user && <p className="cx-dialog-message">{t("Signed in as {name}", { name: user.username })}</p>}
      <div className="cx-list" data-testid="power-menu">
        {actions.map((action, index) => {
          const Icon = ICONS[action.id];
          return (
            <Row
              key={action.id}
              label={action.label}
              detail={action.detail}
              icon={<Icon aria-hidden="true" />}
              tone={action.tone}
              disabled={!action.enabled}
              reason={action.reason}
              autoFocus={index === 0}
              data-testid={`power-${action.id}`}
              onPress={() => void run(action)}
            />
          );
        })}
      </div>
    </Overlay>
  );
}

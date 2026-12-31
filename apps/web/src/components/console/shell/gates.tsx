import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRight, KeyRound, RefreshCw, Smartphone, User } from "lucide-react";
import { Wordmark } from "@/components/brand";
import { api, getApiBase } from "@/lib/api";
import { errorMessage } from "@/lib/http";
import { useInstalledGames } from "@/lib/hooks";
import { t, tn } from "@/lib/i18n";
import {
  UI_SCALES,
  UNDERSCANS,
  stepValue,
  uiScaleLabel,
  underscanLabel,
  useConsoleDisplay,
} from "@/lib/console/display";
import type { DevicePairing } from "@/lib/types";
import { useAuth } from "@/state/auth";
import { dialogs } from "../core/dialogs";
import { maskValue } from "../core/osk";
import { ScopeOptionsProvider } from "../core/context";
import { useConsolePad } from "../core/use-console-pad";
import { Button, Row, Spinner, StepperRow } from "../ui/controls";
import { DialogHost } from "../ui/dialogs";
import { Legend } from "../ui/glyph";
import { FocusScope } from "../ui/scope";
import { ConsoleToasts } from "../ui/toasts";
import { useConsoleTheme, useGlyphFamilySync } from "./use-console-theme";

/* --------------------------------------------------------------------------
   Gates: everything the Console shows before the shell exists.

   Boot, no server, setup pending, offline, signed out (pairing code or an
   account typed on the on-screen keyboard) and the one first-launch step. A
   console that boots cold has no keyboard, so every gate is a focus scope with
   the same ring, the same legend and the same keyboard as the rest.
   -------------------------------------------------------------------------- */

export const FIRST_RUN_KEY = "ludex.console.firstRunDone";

export function firstRunDone(): boolean {
  try {
    return localStorage.getItem(FIRST_RUN_KEY) === "1";
  } catch {
    return false;
  }
}

export function markFirstRunDone(): void {
  try {
    localStorage.setItem(FIRST_RUN_KEY, "1");
  } catch {
    /* a private window keeps the step for the session only */
  }
}

/** The server address as the player must type it on another device. */
export function serverAddressLabel(): string {
  try {
    const base = getApiBase();
    return new URL(base).host || base;
  } catch {
    return typeof window !== "undefined" ? window.location.host : "";
  }
}

function GateFrame({ kind, children, wide = false }: { kind: string; children: ReactNode; wide?: boolean }) {
  const theme = useConsoleTheme();
  const { style: displayStyle } = useConsoleDisplay();
  const pad = useConsolePad();
  useGlyphFamilySync(pad.connected, pad.family);
  return (
    <div className="cx-root" style={{ ...theme.style, ...displayStyle }} {...theme.attributes} data-cx-root="true" data-cx-gate={kind}>
      <ScopeOptionsProvider value={pad.scopeOptions}>
        <div className="cx-gate" data-wide={wide ? "true" : undefined}>
          <Wordmark height={40} cut="console" className="cx-gate-mark" />
          {children}
        </div>
        <DialogHost />
      </ScopeOptionsProvider>
      <ConsoleToasts />
      <Legend />
    </div>
  );
}

/** The boot frame: the wordmark and a quiet pulse, never a web spinner page. */
export function BootGate() {
  return (
    <GateFrame kind="boot">
      <div aria-busy="true">
        <Spinner label={t("Opening the library")} />
      </div>
    </GateFrame>
  );
}

export function NoServerGate({ message }: { message: string }) {
  const { retryBoot } = useAuth();
  return (
    <GateFrame kind="no-server">
      <FocusScope id="gate-no-server" onBack={null} className="cx-gate-body">
        <h1 className="cx-gate-title">{t("The server did not answer")}</h1>
        <p className="cx-gate-lead">{message}</p>
        <p className="cx-gate-note">{t("Check that the Ludex server is running, then try again.")}</p>
        <div className="cx-gate-actions">
          <Button variant="primary" size="lg" autoFocus icon={<RefreshCw aria-hidden="true" />} onPress={retryBoot} data-testid="gate-retry">
            {t("Try again")}
          </Button>
        </div>
      </FocusScope>
    </GateFrame>
  );
}

export function NeedsSetupGate() {
  const { retryBoot } = useAuth();
  return (
    <GateFrame kind="setup">
      <FocusScope id="gate-setup" onBack={null} className="cx-gate-body">
        <h1 className="cx-gate-title">{t("Set up Ludex on the server before using the console.")}</h1>
        <p className="cx-gate-lead">{t("Finish the setup at this address from another device.")}</p>
        <p className="cx-gate-address" data-testid="gate-address">
          {serverAddressLabel()}
        </p>
        <div className="cx-gate-actions">
          <Button variant="primary" size="lg" autoFocus icon={<RefreshCw aria-hidden="true" />} onPress={retryBoot} data-testid="gate-retry">
            {t("Try again")}
          </Button>
        </div>
      </FocusScope>
    </GateFrame>
  );
}

export function OfflineGate({ onRetry }: { onRetry: () => void }) {
  const count = useInstalledGames().data?.length ?? 0;
  return (
    <GateFrame kind="offline">
      <FocusScope id="gate-offline" onBack={null} className="cx-gate-body">
        <h1 className="cx-gate-title">{t("This device is offline.")}</h1>
        <p className="cx-gate-lead">
          {count > 0
            ? tn(count, "1 installed game still plays", "{count} installed games still play")
            : t("Check the network, then try again.")}
        </p>
        <div className="cx-gate-actions">
          <Button variant="primary" size="lg" autoFocus icon={<RefreshCw aria-hidden="true" />} onPress={onRetry} data-testid="gate-retry">
            {t("Try again")}
          </Button>
        </div>
      </FocusScope>
    </GateFrame>
  );
}

/* ------------------------------- signed out ------------------------------- */

export function SignedOutGate() {
  const [mode, setMode] = useState<"pair" | "account">("pair");
  return (
    <GateFrame kind="signed-out" wide>
      {mode === "pair" ? (
        <PairingGate onUseAccount={() => setMode("account")} />
      ) : (
        <AccountGate onPair={() => setMode("pair")} />
      )}
    </GateFrame>
  );
}

function minutesLeft(expiresAt: string): number {
  return Math.max(0, Math.ceil((Date.parse(expiresAt) - Date.now()) / 60_000));
}

/**
 * Pairing: a short code typed on a phone or a computer already signed in. It
 * reuses the desktop handoff exactly: poll the claim, then exchange the code.
 */
function PairingGate({ onUseAccount }: { onUseAccount: () => void }) {
  const { signInWithOidc } = useAuth();
  const [pairing, setPairing] = useState<DevicePairing | null>(null);
  const [claim, setClaim] = useState<{ code: string; expiresAt: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const [, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void api
      .createDevicePairing()
      .then((next) => {
        if (cancelled) return;
        setPairing(next);
        setFailed(false);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!pairing || claim) return;
    let cancelled = false;
    const interval = Math.max(2000, pairing.intervalSeconds * 1000);
    const timer = window.setInterval(() => {
      setTick((value) => value + 1);
      void api
        .claimDesktopHandoff(pairing.state)
        .then((claimed) => {
          if (!cancelled) setClaim(claimed);
        })
        .catch(() => {
          if (cancelled || Date.now() <= Date.parse(pairing.expiresAt)) return;
          void api
            .createDevicePairing()
            .then((next) => {
              if (!cancelled) setPairing(next);
            })
            .catch(() => {
              if (!cancelled) setFailed(true);
            });
        });
    }, interval);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [pairing, claim]);

  useEffect(() => {
    if (!claim) return;
    let cancelled = false;
    let timer: number | undefined;
    const exchange = () => {
      void signInWithOidc(claim.code).catch(() => {
        if (!cancelled && Date.now() < Date.parse(claim.expiresAt)) timer = window.setTimeout(exchange, 2000);
      });
    };
    exchange();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [claim, signInWithOidc]);

  const minutes = pairing ? minutesLeft(pairing.expiresAt) : 5;

  return (
    <FocusScope id="gate-pairing" onBack={null} className="cx-gate-body" data-testid="gate-pairing">
      <h1 className="cx-gate-title">{t("Sign in with this code.")}</h1>
      <p className="cx-gate-lead">
        <Smartphone aria-hidden="true" />
        {t("Open Ludex on your phone or computer, go to Pair, and enter:")}
      </p>
      <p className="cx-gate-code" data-testid="pairing-code" aria-live="polite">
        {pairing?.code ?? "······"}
      </p>
      <p className="cx-gate-address" data-testid="gate-address">
        {serverAddressLabel()}
      </p>
      <p className="cx-gate-note" role="status">
        {failed
          ? t("Could not reach the server. Retrying…")
          : tn(minutes, "Code valid for 1 minute", "Code valid for {count} minutes")}
      </p>
      <div className="cx-gate-actions">
        <Button size="lg" autoFocus icon={<User aria-hidden="true" />} onPress={onUseAccount} data-testid="gate-use-account">
          {t("Or sign in with an account")}
        </Button>
      </div>
    </FocusScope>
  );
}

/** Account sign-in: every field opens the on-screen keyboard. */
function AccountGate({ onPair }: { onPair: () => void }) {
  const { signIn, completeMfaSignIn, setup } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);

  const submit = async (override?: { username?: string; password?: string; code?: string }) => {
    if (busyRef.current) return;
    const name = (override?.username ?? username).trim();
    const secret = override?.password ?? password;
    const otp = (override?.code ?? code).trim();
    if (challenge ? otp.length === 0 : name.length === 0 || secret.length === 0) {
      setError(challenge ? t("Enter the verification code.") : t("Enter your username and password."));
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      if (challenge) {
        await completeMfaSignIn(challenge, otp);
      } else {
        const result = await signIn(name, secret);
        if (result.mfaRequired && result.challengeToken) setChallenge(result.challengeToken);
      }
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const editUsername = async () => {
    const next = await dialogs.keyboard({ title: t("Username"), value: username, submitLabel: t("Done") });
    if (next !== null) setUsername(next);
  };
  const editPassword = async () => {
    const next = await dialogs.keyboard({ title: t("Password"), value: password, kind: "password", submitLabel: t("Done") });
    if (next !== null) setPassword(next);
  };
  const editCode = async () => {
    const next = await dialogs.keyboard({ title: t("Verification code"), value: code, kind: "number", maxLength: 8, submitLabel: t("Sign in") });
    if (next === null) return;
    setCode(next);
    if (next.trim().length > 0) void submit({ code: next });
  };

  return (
    <FocusScope id="gate-account" onBack={onPair} backLabel={t("Pair with a code instead")} className="cx-gate-body" data-testid="gate-account">
      <h1 className="cx-gate-title">{t("You are signed out.")}</h1>
      <p className="cx-gate-lead">{t("Sign in on this device to use the console.")}</p>
      <div className="cx-gate-form">
        {challenge ? (
          <Row
            autoFocus
            icon={<KeyRound aria-hidden="true" />}
            label={t("Verification code")}
            value={code || t("Not set")}
            onPress={() => void editCode()}
            data-testid="gate-code"
          />
        ) : (
          <>
            <Row
              autoFocus
              icon={<User aria-hidden="true" />}
              label={t("Username")}
              value={username || t("Not set")}
              onPress={() => void editUsername()}
              data-testid="gate-username"
            />
            <Row
              icon={<KeyRound aria-hidden="true" />}
              label={t("Password")}
              value={password ? maskValue(password, false) : t("Not set")}
              onPress={() => void editPassword()}
              data-testid="gate-password"
            />
          </>
        )}
      </div>
      {error && (
        <p className="cx-gate-error" role="alert">
          {error}
        </p>
      )}
      <div className="cx-gate-actions">
        <Button variant="primary" size="lg" icon={<ArrowRight aria-hidden="true" />} onPress={() => void submit()} data-testid="gate-sign-in">
          {busy ? t("Signing in…") : t("Sign in")}
        </Button>
        <Button size="lg" icon={<Smartphone aria-hidden="true" />} onPress={onPair} data-testid="gate-use-pairing">
          {t("Pair with a code instead")}
        </Button>
      </div>
      <p className="cx-gate-note">{setup?.serverName ?? "Ludex"} · {serverAddressLabel()}</p>
    </FocusScope>
  );
}

/* -------------------------------- first run ------------------------------- */

/**
 * The one first-launch step: size and safe area, judged on the real screen.
 * The four corner marks sit exactly on the safe-area edge, so the player sees
 * at once whether the TV crops them. B skips the step.
 */
export function FirstRunGate({ onDone }: { onDone: () => void }) {
  const { display, setUiScale, setUnderscan } = useConsoleDisplay();
  const finished = useRef(false);
  const finish = () => {
    if (finished.current) return;
    finished.current = true;
    markFirstRunDone();
    onDone();
  };
  const scaleIndex = UI_SCALES.indexOf(display.uiScale);
  const safeIndex = UNDERSCANS.indexOf(display.underscan);

  return (
    <GateFrame kind="first-run" wide>
      <div className="cx-safe-guide" aria-hidden="true">
        <span data-corner="tl" />
        <span data-corner="tr" />
        <span data-corner="bl" />
        <span data-corner="br" />
      </div>
      <FocusScope id="gate-first-run" onBack={finish} backLabel={t("Skip")} className="cx-gate-body" data-testid="gate-first-run">
        <h1 className="cx-gate-title">{t("Make yourself at home.")}</h1>
        <p className="cx-gate-lead">
          {t("Set the size and the safe area for this screen. You can change them later in Settings.")}
        </p>
        <div className="cx-gate-form">
          <StepperRow
            autoFocus
            label={t("UI scale")}
            detail={t("How large text and artwork are drawn.")}
            value={uiScaleLabel(display.uiScale)}
            canDecrease={scaleIndex > 0}
            canIncrease={scaleIndex < UI_SCALES.length - 1}
            onStep={(delta) => setUiScale(stepValue(UI_SCALES, display.uiScale, delta))}
            data-testid="first-run-scale"
          />
          <StepperRow
            label={t("Safe area")}
            detail={t("Widen it until the four corner marks are fully visible.")}
            value={underscanLabel(display.underscan)}
            canDecrease={safeIndex > 0}
            canIncrease={safeIndex < UNDERSCANS.length - 1}
            onStep={(delta) => setUnderscan(stepValue(UNDERSCANS, display.underscan, delta))}
            data-testid="first-run-safe"
          />
        </div>
        <div className="cx-gate-actions">
          <Button variant="primary" size="lg" icon={<ArrowRight aria-hidden="true" />} onPress={finish} data-testid="first-run-continue">
            {t("Continue")}
          </Button>
        </div>
      </FocusScope>
    </GateFrame>
  );
}

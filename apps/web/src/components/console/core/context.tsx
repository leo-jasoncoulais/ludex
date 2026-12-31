import { createContext, useContext, type ReactNode } from "react";
import type { CueId } from "@/lib/ui-sound-specs";
import type { InputScopeOptions } from "@/lib/input/input-provider";
import type { PadFamily } from "@/lib/controller-identity";
import type { ConsoleLocation, ConsoleTab } from "@/lib/console/routes";
import type { ConsoleSession } from "@/lib/console/use-console-session";
import type { ToastTone } from "@/state/toasts";
import type { PadKey } from "./pad";

/* --------------------------------------------------------------------------
   The Console API every screen talks to.

   A screen never reaches for the router, the sound manager or a dialog
   component directly: it asks the Console. That keeps the rules in one place
   (every navigation replaces the URL, every refused action says why, every
   text entry goes through the on-screen keyboard) and keeps screens small.
   -------------------------------------------------------------------------- */

export interface ConsoleNav {
  /** The current top-level destination. */
  tab: ConsoleTab;
  /** What the top screen shows. */
  location: ConsoleLocation;
  /** Number of screens above the tab; 0 on a tab root. */
  depth: number;
  /** Push a screen (`consolePathFor(...)`). */
  go: (path: string) => void;
  /** Pop one screen. On a tab root, returns Home; on Home, does nothing. */
  back: () => void;
  /** Jump to a tab, dropping any pushed screens. */
  switchTab: (tab: ConsoleTab, path?: string) => void;
  /** Replace the top screen's URL without remounting it (settings section). */
  replace: (path: string) => void;
}

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel: string;
  cancelLabel?: string;
  /** A destructive confirm is drawn in the danger colour and never pre-selected. */
  danger?: boolean;
}

export interface ChoiceOption<T> {
  value: T;
  label: string;
  detail?: string;
  disabled?: boolean;
  /** Why a disabled option cannot be chosen. */
  reason?: string;
}

export interface ChooseOptions<T> {
  title: string;
  message?: string;
  options: readonly ChoiceOption<T>[];
  /** Pre-selected and ticked. */
  value?: T;
}

export interface KeyboardOptions {
  title: string;
  /** The current value; the keyboard opens with it. */
  value?: string;
  placeholder?: string;
  /** `password` masks the field; `number` opens on digits; `url` shows `.` `:` `/`. */
  kind?: "text" | "password" | "number" | "url";
  maxLength?: number;
  submitLabel?: string;
}

export interface LaunchTarget {
  id: number;
  title: string;
  coverUrl?: string | null;
  backgroundUrl?: string | null;
}

export interface ConsoleApi {
  nav: ConsoleNav;
  session: ConsoleSession;
  pad: {
    connected: boolean;
    /** Glyph family for hints; `keyboard` while keys drive the screen. */
    family: PadFamily | "keyboard";
    name: string | null;
    scopeOptions: InputScopeOptions;
  };
  /** Play a cue (and its haptic pattern when a pad made the press). */
  cue: (cue: CueId) => void;
  /** Console-styled toast. Use it to explain a refused action. */
  toast: (toast: { title: string; description?: string; tone?: ToastTone }) => void;
  /** Ask a yes/no question. Resolves `false` on B. */
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  /** Pick one value from a list. Resolves `null` on B. */
  choose: <T>(options: ChooseOptions<T>) => Promise<T | null>;
  /** Open the on-screen keyboard. Resolves `null` on B. */
  keyboard: (options: KeyboardOptions) => Promise<string | null>;
  /** Open the power menu. */
  openPower: () => void;
  /** Start a game behind the full-screen launch plate. */
  launch: (game: LaunchTarget, executable?: string | null) => void;
  /** Full-bleed artwork behind the current screen; `null` clears it. */
  setBackdrop: (art: { title: string; url: string | null } | null) => void;
  /** Fallback handlers a screen did not claim (bumpers, Start, Y). */
  globalShortcut: (key: PadKey) => (() => void) | null;
}

const ConsoleContext = createContext<ConsoleApi | null>(null);

export function ConsoleProvider({ value, children }: { value: ConsoleApi; children: ReactNode }) {
  return <ConsoleContext.Provider value={value}>{children}</ConsoleContext.Provider>;
}

export function useConsole(): ConsoleApi {
  const value = useContext(ConsoleContext);
  if (!value) throw new Error("useConsole must be used inside the Console shell");
  return value;
}

/** Gates render before the shell exists; they get `null`. */
export function useOptionalConsole(): ConsoleApi | null {
  return useContext(ConsoleContext);
}

/** Whether the screen that renders this hook is the one on top. */
const ScreenActiveContext = createContext(true);
export const ScreenActiveProvider = ScreenActiveContext.Provider;
export function useScreenActive(): boolean {
  return useContext(ScreenActiveContext);
}

/**
 * Pad options for scopes that live outside the shell (the gates): the same
 * profile resolution as the Console, so Start, Guide and the triggers are
 * mapped before anyone is signed in.
 */
const ScopeOptionsContext = createContext<InputScopeOptions | undefined>(undefined);
export const ScopeOptionsProvider = ScopeOptionsContext.Provider;
export function useScopeOptions(): InputScopeOptions | undefined {
  return useContext(ScopeOptionsContext);
}

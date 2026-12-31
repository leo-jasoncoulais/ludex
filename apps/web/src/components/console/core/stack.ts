import {
  consoleLocationFor,
  consolePathFor,
  consoleStackFor,
  isConsoleTab,
  tabForSurface,
  type ConsoleTab,
} from "@/lib/console/routes";

/* --------------------------------------------------------------------------
   The screen stack.

   The five tabs stay mounted once visited and pushed screens sit on top of the
   current tab, so B (or a bumper) returns to the exact element, scroll
   position and filter the player left: there is no state to restore because
   nothing was torn down. These are the pure transitions; the shell applies
   them and mirrors the top path into the URL.
   -------------------------------------------------------------------------- */

export interface StackEntry {
  /** Stable identity: a screen keeps its React state as long as its key lives. */
  key: number;
  path: string;
}

export interface StackState {
  tab: ConsoleTab;
  /** Visited tabs stay mounted. */
  tabs: Partial<Record<ConsoleTab, StackEntry>>;
  /** Screens pushed above the current tab, bottom first. */
  pushed: StackEntry[];
}

let nextKey = 0;
const entry = (path: string): StackEntry => ({ key: ++nextKey, path });

function withTab(state: Pick<StackState, "tabs"> | undefined, tab: ConsoleTab, path: string): StackState["tabs"] {
  const existing = state?.tabs[tab];
  return { ...state?.tabs, [tab]: existing ? { ...existing, path } : entry(path) };
}

/** The stack a path stands for; tabs already mounted in `previous` are kept. */
export function stackFromPath(pathname: string, previous?: StackState): StackState {
  const [root = consolePathFor("home"), ...rest] = consoleStackFor(pathname);
  const tab = tabForSurface(consoleLocationFor(root)?.surface ?? "home");
  return { tab, tabs: withTab(previous, tab, root), pushed: rest.map(entry) };
}

/** The path of the screen on top: what the URL shows. */
export function topPath(state: StackState): string {
  return state.pushed.at(-1)?.path ?? state.tabs[state.tab]?.path ?? consolePathFor(state.tab);
}

/** The key of the screen that owns the pad. */
export function topKey(state: StackState): number | undefined {
  return state.pushed.at(-1)?.key ?? state.tabs[state.tab]?.key;
}

/** Jump to a tab, dropping whatever was pushed. */
export function switchTab(state: StackState, tab: ConsoleTab, path?: string): StackState {
  const next = path ?? state.tabs[tab]?.path ?? consolePathFor(tab);
  if (state.tab === tab && state.pushed.length === 0 && state.tabs[tab]?.path === next) return state;
  return { tab, tabs: withTab(state, tab, next), pushed: [] };
}

/** Open a path: a tab path switches tab, anything else is pushed on top. */
export function pushPath(state: StackState, path: string): StackState {
  if (topPath(state) === path) return state;
  const target = consoleLocationFor(path);
  if (target && isConsoleTab(target.surface)) return switchTab(state, target.surface, path);
  return { ...state, pushed: [...state.pushed, entry(path)] };
}

/** B: pop one screen; on a tab root return Home; on Home there is nowhere to go. */
export function popPath(state: StackState): StackState {
  if (state.pushed.length > 0) return { ...state, pushed: state.pushed.slice(0, -1) };
  if (state.tab !== "home") return switchTab(state, "home");
  return state;
}

/** Change the top screen's path without remounting it (a settings section). */
export function replacePath(state: StackState, path: string): StackState {
  if (topPath(state) === path) return state;
  const last = state.pushed.at(-1);
  if (last) return { ...state, pushed: [...state.pushed.slice(0, -1), { ...last, path }] };
  return { ...state, tabs: withTab(state, state.tab, path) };
}

/** Every mounted screen, oldest first, so React never reorders the hosts. */
export function mountedEntries(state: StackState): StackEntry[] {
  const tabs = Object.values(state.tabs).filter((item): item is StackEntry => Boolean(item));
  return [...tabs.sort((a, b) => a.key - b.key), ...state.pushed];
}

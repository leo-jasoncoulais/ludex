/**
 * Console route table.
 *
 * The Console is a lazy top-level sibling of the desktop shell, so its URL is
 * the source of truth for what is on screen: a cold deep link, a desktop
 * shortcut and an in-shell push all resolve through this module. It is pure,
 * so the routing rules are tested without a DOM.
 */

export const CONSOLE_ROOT = "/console";
/** The pre-2.0 route. It redirects for one release, then disappears. */
export const LEGACY_CONSOLE_ROOT = "/bigpicture";

/** The five top-level destinations, in bumper (LB/RB) order. */
export const CONSOLE_TABS = ["home", "library", "downloads", "notifications", "settings"] as const;
export type ConsoleTab = (typeof CONSOLE_TABS)[number];

export type ConsoleSurface = ConsoleTab | "game" | "search" | "collections" | "collection" | "power";

export interface ConsoleLocation {
  surface: ConsoleSurface;
  /** `/console/game/:id`; `null` when the segment is not a positive integer. */
  gameId: number | null;
  /** `/console/collections/:id`. */
  collectionId: number | null;
  /** `/console/settings/:section`; `null` opens the first section. */
  section: string | null;
}

const SURFACE_SEGMENTS: Record<string, ConsoleSurface> = {
  "": "home",
  library: "library",
  downloads: "downloads",
  notifications: "notifications",
  settings: "settings",
  search: "search",
  collections: "collections",
  power: "power",
};

function positiveInteger(value: string): number | null {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

const HOME: ConsoleLocation = { surface: "home", gameId: null, collectionId: null, section: null };

/**
 * Parse a pathname. Anything under `/console` that is not a known surface is
 * Home: a typo, a stale bookmark or a removed surface lands on the front room
 * instead of a dead screen. A path outside the tree returns `null` so callers
 * can tell "not the console" apart from "the console's home".
 */
export function consoleLocationFor(pathname: string): ConsoleLocation | null {
  const path = pathname.replace(/\/+$/, "");
  if (path !== CONSOLE_ROOT && !path.startsWith(`${CONSOLE_ROOT}/`)) return null;
  const rest = path.slice(CONSOLE_ROOT.length).replace(/^\/+/, "");
  const [head = "", tail = ""] = rest.split("/");

  if (head === "game") {
    const gameId = positiveInteger(tail);
    return gameId ? { ...HOME, surface: "game", gameId } : HOME;
  }
  if (head === "collections" && tail) {
    const collectionId = positiveInteger(tail);
    return collectionId
      ? { ...HOME, surface: "collection", collectionId }
      : { ...HOME, surface: "collections" };
  }
  if (head === "settings") {
    return { ...HOME, surface: "settings", section: tail ? decodeURIComponent(tail) : null };
  }
  return { ...HOME, surface: SURFACE_SEGMENTS[head] ?? "home" };
}

/** One release of compatibility: `/bigpicture` lands on `/console`. */
export function legacyConsoleRedirect(pathname: string): string | null {
  return pathname.replace(/\/+$/, "") === LEGACY_CONSOLE_ROOT ? CONSOLE_ROOT : null;
}

export interface ConsolePathOptions {
  gameId?: number | null;
  collectionId?: number | null;
  section?: string | null;
}

/** The canonical path for a surface; every navigation in the shell uses this. */
export function consolePathFor(surface: ConsoleSurface, options: ConsolePathOptions = {}): string {
  switch (surface) {
    case "home":
      return CONSOLE_ROOT;
    case "game":
      return options.gameId ? `${CONSOLE_ROOT}/game/${options.gameId}` : `${CONSOLE_ROOT}/library`;
    case "collection":
      return options.collectionId
        ? `${CONSOLE_ROOT}/collections/${options.collectionId}`
        : `${CONSOLE_ROOT}/collections`;
    case "settings":
      return options.section
        ? `${CONSOLE_ROOT}/settings/${encodeURIComponent(options.section)}`
        : `${CONSOLE_ROOT}/settings`;
    default:
      return `${CONSOLE_ROOT}/${surface}`;
  }
}

export function isConsoleTab(surface: ConsoleSurface): surface is ConsoleTab {
  return (CONSOLE_TABS as readonly string[]).includes(surface);
}

/** The tab a surface belongs to: what B eventually returns to. */
export function tabForSurface(surface: ConsoleSurface): ConsoleTab {
  if (isConsoleTab(surface)) return surface;
  if (surface === "collections" || surface === "collection" || surface === "search") return "library";
  return "home";
}

/**
 * The screens that sit under a deep link, root first. `/console/game/7` opens
 * the game page on top of Home, so B has somewhere to go.
 */
export function consoleStackFor(pathname: string): string[] {
  const location = consoleLocationFor(pathname) ?? HOME;
  const tab = consolePathFor(tabForSurface(location.surface));
  switch (location.surface) {
    case "game":
      return [tab, consolePathFor("game", { gameId: location.gameId })];
    case "search":
      return [tab, consolePathFor("search")];
    case "collections":
      return [tab, consolePathFor("collections")];
    case "collection":
      return [tab, consolePathFor("collections"), consolePathFor("collection", { collectionId: location.collectionId })];
    case "settings":
      return [consolePathFor("settings", { section: location.section })];
    case "power":
      return [tab];
    default:
      return [tab];
  }
}

/** Step through the tabs with the bumpers; the ends do not wrap. */
export function stepTab(current: ConsoleTab, delta: -1 | 1): ConsoleTab {
  const index = CONSOLE_TABS.indexOf(current);
  return CONSOLE_TABS[Math.min(CONSOLE_TABS.length - 1, Math.max(0, index + delta))] ?? current;
}

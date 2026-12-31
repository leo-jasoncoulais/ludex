import { useSyncExternalStore } from "react";
import type { HomeRailId } from "./home-rails";

/* --------------------------------------------------------------------------
   Home screen preferences.

   What the Console's Home shows is a choice of the television it runs on, so
   it is stored on the device (`localStorage`), never in the account document.
   One module store shared by Settings (which edits it) and Home (which reads
   it): a toggle in Settings is on screen the moment the player presses B.

   Everything that decides a value is pure and exported, so the rules (a
   stored value is never trusted, Home can never be emptied) are tested
   without a DOM.
   -------------------------------------------------------------------------- */

export const HOME_PREFS_KEY = "ludex.console.home";

/** The rails Home can draw, in the order it draws them. */
export const HOME_RAIL_IDS: readonly HomeRailId[] = ["continue", "installed", "favourites", "updates", "library"];

/** The tab the Console opens on. */
export const HOME_STARTS = ["home", "library"] as const;
export type HomeStart = (typeof HOME_STARTS)[number];

export interface HomePrefs {
  /** Which rails are drawn. A rail with no games is skipped whatever this says. */
  rails: Record<HomeRailId, boolean>;
  /** The tab a cold start lands on. */
  startOn: HomeStart;
  /** Paint the focused game's artwork behind Home. */
  artworkWall: boolean;
}

export type HomePrefsPatch = Partial<Omit<HomePrefs, "rails">> & { rails?: Partial<Record<HomeRailId, boolean>> };

export const DEFAULT_HOME_PREFS: HomePrefs = {
  rails: { continue: true, installed: true, favourites: true, updates: true, library: true },
  startOn: "home",
  artworkWall: true,
};

function freshDefaults(): HomePrefs {
  return { ...DEFAULT_HOME_PREFS, rails: { ...DEFAULT_HOME_PREFS.rails } };
}

/**
 * Whatever was stored, a valid document comes out. Unknown rails are dropped,
 * missing ones take their default, and a document that hides every rail is
 * given its rails back: an empty Home is a dead end on a console.
 */
export function sanitizeHomePrefs(value: unknown): HomePrefs {
  if (!value || typeof value !== "object") return freshDefaults();
  const record = value as Record<string, unknown>;
  const stored = record.rails && typeof record.rails === "object" ? (record.rails as Record<string, unknown>) : {};
  const rails = { ...DEFAULT_HOME_PREFS.rails };
  for (const id of HOME_RAIL_IDS) {
    if (typeof stored[id] === "boolean") rails[id] = stored[id];
  }
  if (!HOME_RAIL_IDS.some((id) => rails[id])) Object.assign(rails, DEFAULT_HOME_PREFS.rails);
  return {
    rails,
    startOn: (HOME_STARTS as readonly unknown[]).includes(record.startOn)
      ? (record.startOn as HomeStart)
      : DEFAULT_HOME_PREFS.startOn,
    artworkWall: typeof record.artworkWall === "boolean" ? record.artworkWall : DEFAULT_HOME_PREFS.artworkWall,
  };
}

/** A shallow patch for the scalars, a per-rail patch for the rails. */
export function mergeHomePrefs(current: HomePrefs, patch: HomePrefsPatch): HomePrefs {
  return sanitizeHomePrefs({ ...current, ...patch, rails: { ...current.rails, ...patch.rails } });
}

/** The rails to draw, in Home's order. */
export function visibleHomeRails(prefs: HomePrefs): HomeRailId[] {
  return HOME_RAIL_IDS.filter((id) => prefs.rails[id]);
}

/** False for the only rail still shown: hiding it would empty Home. */
export function canHideHomeRail(prefs: HomePrefs, id: HomeRailId): boolean {
  return !prefs.rails[id] || visibleHomeRails(prefs).length > 1;
}

export function sameHomePrefs(a: HomePrefs, b: HomePrefs): boolean {
  return a.startOn === b.startOn && a.artworkWall === b.artworkWall && HOME_RAIL_IDS.every((id) => a.rails[id] === b.rails[id]);
}

export function isDefaultHomePrefs(prefs: HomePrefs): boolean {
  return sameHomePrefs(prefs, DEFAULT_HOME_PREFS);
}

/* ---------------------------------- store --------------------------------- */

export type HomePrefsStorage = Pick<Storage, "getItem" | "setItem">;

export function readHomePrefs(storage: HomePrefsStorage | null | undefined, key: string = HOME_PREFS_KEY): HomePrefs {
  if (!storage) return freshDefaults();
  try {
    const raw = storage.getItem(key);
    return raw ? sanitizeHomePrefs(JSON.parse(raw)) : freshDefaults();
  } catch {
    return freshDefaults();
  }
}

function storage(): HomePrefsStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

let current: HomePrefs | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function getHomePrefs(): HomePrefs {
  if (current === null) current = readHomePrefs(storage());
  return current;
}

/** Applies and persists. Safe outside React. Returns the sanitised value. */
export function setHomePrefs(next: HomePrefs): HomePrefs {
  const clean = sanitizeHomePrefs(next);
  if (current && sameHomePrefs(clean, current)) return current;
  current = clean;
  try {
    storage()?.setItem(HOME_PREFS_KEY, JSON.stringify(clean));
  } catch {
    /* session-only when storage is blocked */
  }
  emit();
  return clean;
}

export function updateHomePrefs(patch: HomePrefsPatch): HomePrefs {
  return setHomePrefs(mergeHomePrefs(getHomePrefs(), patch));
}

/** Show or hide one rail. Hiding the last visible rail is refused. */
export function setHomeRailShown(id: HomeRailId, shown: boolean): HomePrefs {
  const prefs = getHomePrefs();
  if (!shown && !canHideHomeRail(prefs, id)) return prefs;
  return updateHomePrefs({ rails: { [id]: shown } });
}

export function setHomeStart(startOn: HomeStart): HomePrefs {
  return updateHomePrefs({ startOn });
}

export function setHomeArtworkWall(artworkWall: boolean): HomePrefs {
  return updateHomePrefs({ artworkWall });
}

export function resetHomePrefs(): HomePrefs {
  return setHomePrefs(freshDefaults());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (typeof window === "undefined") return () => listeners.delete(listener);
  // Another window (or the desktop shell) wrote the same key.
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== HOME_PREFS_KEY) return;
    const next = readHomePrefs(storage());
    if (current && sameHomePrefs(next, current)) return;
    current = next;
    emit();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** The live preferences. Edit them with the setters above. */
export function useHomePrefs(): HomePrefs {
  return useSyncExternalStore(subscribe, getHomePrefs, () => DEFAULT_HOME_PREFS);
}

/** Tests reset the module store between cases. */
export function resetHomePrefsStore(): void {
  current = null;
}

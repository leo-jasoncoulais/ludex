import { request } from "@/lib/api";
import { USING_MOCKS } from "@/lib/flags";

export type StoreId = "steam" | "epic";

export interface OwnedGame {
  source: StoreId;
  externalId: string;
  title: string;
  playtimeMinutes: number;
}

export interface OwnedLibrary {
  accounts: { source: StoreId; accountId: string | null; syncedAt: string }[];
  games: OwnedGame[];
  steamKeyConfigured: boolean;
}

/** The demo build has no server, so it only ever shows an empty library. */
const EMPTY: OwnedLibrary = { accounts: [], games: [], steamKeyConfigured: false };

export const ownedLibraryApi = {
  get: (): Promise<OwnedLibrary> =>
    USING_MOCKS ? Promise.resolve(EMPTY) : request("/owned-library"),
  syncSteam: (steamId: string, apiKey: string): Promise<OwnedLibrary> =>
    request("/owned-library/steam/sync", { method: "POST", body: { steamId, apiKey: apiKey || null } }),
  importEpic: (library: unknown): Promise<OwnedLibrary> =>
    request("/owned-library/epic/import", { method: "POST", body: { library } }),
  unlink: (source: StoreId): Promise<void> =>
    request(`/owned-library/${source}`, { method: "DELETE" }),
};

/** Opens the game in the store client, which offers to install it if needed. */
export function storeUri(game: OwnedGame): string {
  const id = encodeURIComponent(game.externalId);
  return game.source === "steam"
    ? `steam://run/${id}`
    : `com.epicgames.launcher://apps/${id}?action=launch`;
}

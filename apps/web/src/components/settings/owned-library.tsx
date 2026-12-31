import { useEffect, useState, type ChangeEvent } from "react";
import { SettingsGroup } from "@/components/settings/settings-section";
import { Button, Input } from "@/components/ui/controls";
import { formatRelativeTime, t } from "@/lib/i18n";
import { isNative, native } from "@/lib/native";
import { ownedLibraryApi, storeUri, type OwnedGame, type OwnedLibrary, type StoreId } from "@/lib/owned-library";
import { useToast } from "@/state/toasts";

/** Rows rendered at once; the search box reaches the rest. */
const VISIBLE = 100;
const STORE_NAMES: Record<StoreId, string> = { steam: "Steam", epic: "Epic Games" };

/** Sync the games an account owns on Steam and Epic, installed or not. */
export function OwnedLibraryPanel() {
  const { push } = useToast();
  const [library, setLibrary] = useState<OwnedLibrary | null>(null);
  const [steamId, setSteamId] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const apply = (next: OwnedLibrary) => {
    setLibrary(next);
    const linked = next.accounts.find((account) => account.source === "steam")?.accountId;
    if (linked) setSteamId(linked);
  };

  const run = async (task: () => Promise<OwnedLibrary>, done?: string) => {
    setBusy(true);
    setError("");
    try {
      apply(await task());
      if (done) push({ title: done, tone: "success" });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void run(ownedLibraryApi.get);
    // Loaded once when the section opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const importEpic = (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;
    void run(async () => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        throw new Error(t("This file is not valid JSON."));
      }
      return ownedLibraryApi.importEpic(parsed);
    }, t("Epic library imported")).finally(() => {
      input.value = "";
    });
  };

  const unlink = (source: StoreId) =>
    run(async () => {
      await ownedLibraryApi.unlink(source);
      return ownedLibraryApi.get();
    });

  const open = (game: OwnedGame) => {
    const uri = storeUri(game);
    if (!isNative()) {
      window.location.href = uri;
      return;
    }
    native.openExternalUrl(uri).catch((cause) => setError(String(cause)));
  };

  const needle = query.trim().toLocaleLowerCase();
  const matches = (library?.games ?? []).filter((game) => game.title.toLocaleLowerCase().includes(needle));

  return (
    <SettingsGroup
      title={t("Steam and Epic libraries")}
      description={t("List every game you own on these stores, installed or not. Only your account sees this list.")}
    >
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void run(() => ownedLibraryApi.syncSteam(steamId.trim(), apiKey.trim()), t("Steam library synced"));
        }}
      >
        <Input
          className="max-w-[280px]"
          aria-label={t("SteamID64 or profile URL")}
          placeholder={t("SteamID64 or profile URL")}
          value={steamId}
          onChange={(event) => setSteamId(event.target.value)}
        />
        <Input
          className="max-w-[280px]"
          type="password"
          autoComplete="off"
          aria-label={t("Steam Web API key")}
          placeholder={
            library?.steamKeyConfigured ? t("API key (optional)") : t("Steam Web API key")
          }
          value={apiKey}
          onChange={(event) => setApiKey(event.target.value)}
        />
        <Button type="submit" loading={busy} disabled={!steamId.trim()}>
          {t("Sync Steam")}
        </Button>
      </form>
      <p className="mt-2 text-meta text-ink-3">
        {t("Get a key at steamcommunity.com/dev/apikey. It is used once and not saved. “Game details” must be public.")}
      </p>

      <label className="mt-4 flex flex-col gap-1.5">
        <span className="text-label text-ink-2">{t("Epic library file")}</span>
        <input type="file" accept=".json,application/json" disabled={busy} onChange={importEpic} className="text-meta text-ink-2" />
        <span className="text-meta text-ink-3">
          {t("Choose Heroic’s legendary_library.json, or the output of “legendary list --json”.")}
        </span>
      </label>

      {error && (
        <p role="alert" className="mt-3 text-meta text-danger">
          {error}
        </p>
      )}

      {library?.accounts.map((account) => (
        <div key={account.source} className="mt-3 flex items-center justify-between gap-3 text-meta text-ink-2">
          <span>
            {t("{source}: synced {when}", {
              source: STORE_NAMES[account.source],
              when: formatRelativeTime(account.syncedAt),
            })}
          </span>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void unlink(account.source)}>
            {t("Remove")}
          </Button>
        </div>
      ))}

      {!!library?.games.length && (
        <div className="mt-4">
          <Input
            type="search"
            aria-label={t("Search owned games")}
            placeholder={t("Search owned games")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <p className="py-2 text-meta text-ink-3">
            {t("{shown} of {total} games", { shown: Math.min(matches.length, VISIBLE), total: matches.length })}
          </p>
          <ul className="max-h-96 overflow-y-auto border-t border-line">
            {matches.slice(0, VISIBLE).map((game) => (
              <li key={`${game.source}:${game.externalId}`} className="flex items-center gap-3 border-b border-line py-1.5">
                <span className="min-w-0 flex-1 truncate text-body text-ink">{game.title}</span>
                <span className="text-meta text-ink-3">{STORE_NAMES[game.source]}</span>
                <Button size="sm" variant="ghost" onClick={() => open(game)}>
                  {t("Open")}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </SettingsGroup>
  );
}

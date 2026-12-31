import { useCallback, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { errorMessage } from "@/lib/http";
import { useLibraryGames } from "@/lib/hooks";
import { t, tn } from "@/lib/i18n";
import { qk } from "@/lib/query-keys";
import type { Collection, GameSummary } from "@/lib/types";
import { useConsole } from "../../core/context";
import { EmptyState, Spinner } from "../../ui/controls";
import { Overlay, Scroller } from "../../ui/scope";
import { GameGrid, type GameGridHandle } from "./game-grid";
import { tileCaption } from "./labels";

const NO_IDS: ReadonlySet<number> = new Set();

/**
 * Pick games for a shelf: the library as a wall, A ticks a poster, Start adds
 * what is ticked. Games already on the shelf are left out.
 */
export function AddGamesPicker({
  collection,
  existing,
  onClose,
}: {
  collection: Pick<Collection, "id" | "name">;
  /** Games already in the collection. */
  existing: ReadonlySet<number>;
  onClose: () => void;
}) {
  const { toast, cue } = useConsole();
  const queryClient = useQueryClient();
  const library = useLibraryGames();
  const gridRef = useRef<GameGridHandle>(null);
  const [selected, setSelected] = useState<ReadonlySet<number>>(NO_IDS);
  const [saving, setSaving] = useState(false);

  const candidates = useMemo(() => library.items.filter((game) => !existing.has(game.id)), [library.items, existing]);
  const { hasNextPage, isFetchingNextPage, isError, fetchNextPage } = library;
  const onNearEnd = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage && !isError) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, isError, fetchNextPage]);

  const toggle = useCallback((game: GameSummary) => {
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(game.id)) next.add(game.id);
      return next;
    });
  }, []);
  const caption = useCallback((game: GameSummary) => tileCaption("title", game), []);

  const save = async () => {
    if (saving) return;
    if (selected.size === 0) {
      onClose();
      return;
    }
    setSaving(true);
    try {
      const result = await api.addCollectionGames(collection.id, [...selected]);
      void queryClient.invalidateQueries({ queryKey: qk.collections.games(collection.id) });
      void queryClient.invalidateQueries({ queryKey: qk.collections.detail(collection.id) });
      void queryClient.invalidateQueries({ queryKey: qk.collections.root });
      toast({
        title: tn(result.added, "1 game added", "{count} games added"),
        description: t("{collection} now holds {total}.", { collection: collection.name, total: result.total }),
        tone: "success",
      });
      onClose();
    } catch (cause) {
      cue("error");
      toast({ title: t("Could not add the games"), description: errorMessage(cause), tone: "danger" });
      setSaving(false);
    }
  };

  const page = (direction: -1 | 1) => {
    if (gridRef.current?.page(direction)) cue("move");
  };

  return (
    <Overlay
      id="collection-add"
      variant="full"
      aria-label={t("Add games")}
      onClose={onClose}
      backLabel={t("Cancel")}
      confirmLabel={candidates.length > 0 ? t("Tick") : null}
      shortcuts={{
        start: { label: selected.size > 0 ? tn(selected.size, "Add 1 game", "Add {count} games") : t("Done"), run: () => void save() },
        lt: candidates.length > 0 ? { label: t("Page"), run: () => page(-1), repeat: true } : null,
        rt: candidates.length > 0 ? { label: t("Page"), run: () => page(1), repeat: true } : null,
      }}
      panelClassName="cx-picker"
      data-testid="collection-add"
    >
      <Scroller axis="y" align="start" className="cx-lib-scroller cx-picker-scroller">
        <div className="cx-lib-sheet" data-cx-snap="">
          <header className="cx-lib-head">
            <div className="cx-lib-heading">
              <h2 className="cx-page-title">{t("Add games")}</h2>
              <p className="cx-page-sub">{t("to “{collection}”", { collection: collection.name })}</p>
            </div>
            <p className="cx-page-sub" data-testid="collection-add-count" aria-live="polite">
              {saving ? t("Adding…") : tn(selected.size, "1 game ticked", "{count} games ticked")}
            </p>
          </header>
          {library.isPending ? (
            <div className="cx-empty cx-lib-empty">
              <Spinner label={t("Opening the library")} />
            </div>
          ) : candidates.length === 0 ? (
            <div className="cx-lib-empty">
              <EmptyState title={t("Nothing left to add.")} message={t("Every game in the library is already on this shelf.")} />
            </div>
          ) : (
            <GameGrid
              games={candidates}
              installed={NO_IDS}
              updates={NO_IDS}
              marked={selected}
              autoFocus
              caption={caption}
              onOpen={toggle}
              onNearEnd={onNearEnd}
              handleRef={gridRef}
              aria-label={t("Games")}
            />
          )}
        </div>
      </Scroller>
    </Overlay>
  );
}

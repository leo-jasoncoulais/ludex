import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { Copy, LayoutGrid, Pencil, Plus, Sparkles, Trash2 } from "lucide-react";
import { ArtPlate } from "@/components/art/cover";
import { api } from "@/lib/api";
import { rulesSummary } from "@/lib/collections";
import { LIBRARY_PAGE_SIZE, flattenLibraryPages, nextLibraryPage, useInstalledMap, useUpdateMap } from "@/lib/hooks";
import { errorMessage } from "@/lib/http";
import { t, tn } from "@/lib/i18n";
import { qk } from "@/lib/query-keys";
import { consolePathFor } from "@/lib/console/routes";
import type { Collection, GameSummary } from "@/lib/types";
import { useConsole, useScreenActive } from "../core/context";
import { Button, EmptyState, MetaLine, Spinner, Tag } from "../ui/controls";
import { Focusable, Screen, Scroller } from "../ui/scope";
import { AddGamesPicker } from "./library/add-games";
import { GameGrid, type GameGridHandle } from "./library/game-grid";
import { tileCaption } from "./library/labels";
import { useOpener } from "./library/use-opener";

/* --------------------------------------------------------------------------
   Collections.

   A collection is a shelf. The list shows each one as a shelf of its first
   covers; opening one shows its games on the same wall the Library uses. A
   shelf the player owns can be created, renamed, filled and deleted from the
   sofa; the rules of a smart shelf are read here and edited on the desktop.
   -------------------------------------------------------------------------- */

const COLLECTION_NAME_MAX = 80;
const PREVIEW_COVERS = 4;

function useIdSet(map: ReadonlyMap<number, unknown>): ReadonlySet<number> {
  const key = [...map.keys()].join(",");
  return useMemo(() => new Set(key ? key.split(",").map(Number) : []), [key]);
}

function ownerName(collection: Collection): string {
  return collection.owner.displayName ?? collection.owner.username;
}

function visibilityLabel(collection: Collection): string {
  return collection.visibility === "public" ? t("Public") : collection.visibility === "unlisted" ? t("Link only") : t("Private");
}

/** Create, rename, delete and copy: one API call each, the name typed on the on-screen keyboard. */
function useCollectionActions() {
  const { nav, keyboard, confirm, toast, cue } = useConsole();
  const queryClient = useQueryClient();

  const fail = useCallback(
    (title: string, cause: unknown) => {
      cue("error");
      toast({ title, description: errorMessage(cause), tone: "danger" });
    },
    [cue, toast],
  );

  const create = useCallback(async () => {
    const typed = await keyboard({ title: t("New collection name"), maxLength: COLLECTION_NAME_MAX, submitLabel: t("Create") });
    const name = typed?.trim();
    if (!name) return;
    try {
      const created = await api.createCollection({ name, kind: "manual" });
      await queryClient.invalidateQueries({ queryKey: qk.collections.root });
      toast({ title: t("Collection created"), description: created.name, tone: "success" });
      nav.go(consolePathFor("collection", { collectionId: created.id }));
    } catch (cause) {
      fail(t("Could not create the collection"), cause);
    }
  }, [keyboard, queryClient, toast, nav, fail]);

  const rename = useCallback(
    async (collection: Collection) => {
      const typed = await keyboard({
        title: t("Collection name"),
        value: collection.name,
        maxLength: COLLECTION_NAME_MAX,
        submitLabel: t("Rename"),
      });
      const name = typed?.trim();
      if (!name || name === collection.name) return;
      try {
        await api.updateCollection(collection.id, { name });
        void queryClient.invalidateQueries({ queryKey: qk.collections.root });
        void queryClient.invalidateQueries({ queryKey: qk.collections.detail(collection.id) });
        toast({ title: t("Collection updated"), description: name, tone: "success" });
      } catch (cause) {
        fail(t("Could not rename the collection"), cause);
      }
    },
    [keyboard, queryClient, toast, fail],
  );

  const remove = useCallback(
    async (collection: Collection) => {
      const accepted = await confirm({
        title: t("Delete this collection?"),
        message: t("“{collection}” will be removed. The games stay in the library.", { collection: collection.name }),
        confirmLabel: t("Delete collection"),
        danger: true,
      });
      if (!accepted) return;
      try {
        await api.deleteCollection(collection.id);
        void queryClient.invalidateQueries({ queryKey: qk.collections.root });
        toast({ title: t("Collection deleted"), description: collection.name, tone: "success" });
        nav.back();
      } catch (cause) {
        fail(t("Could not delete the collection"), cause);
      }
    },
    [confirm, queryClient, toast, nav, fail],
  );

  const copy = useCallback(
    async (collection: Collection) => {
      const accepted = await confirm({
        title: t("Copy to my collections"),
        message: t("A private copy is created in your account. Game files are never copied or downloaded."),
        confirmLabel: t("Copy"),
      });
      if (!accepted) return;
      try {
        const result = await api.importCollection({ sourceId: collection.id });
        await queryClient.invalidateQueries({ queryKey: qk.collections.root });
        toast({
          title: result.created ? t("Collection copied") : t("Collection is already in your library"),
          description: t("“{collection}” is now one of your private shelves.", { collection: result.collection.name }),
          tone: "success",
        });
        nav.replace(consolePathFor("collection", { collectionId: result.collection.id }));
      } catch (cause) {
        fail(t("Could not copy the collection"), cause);
      }
    },
    [confirm, queryClient, toast, nav, fail],
  );

  const removeGame = useCallback(
    async (collection: Collection, game: GameSummary) => {
      const accepted = await confirm({
        title: t("Remove {title} from this collection?", { title: game.title }),
        message: t("The game stays in the library."),
        confirmLabel: t("Remove"),
        danger: true,
      });
      if (!accepted) return;
      try {
        await api.removeCollectionGame(collection.id, game.id);
        void queryClient.invalidateQueries({ queryKey: qk.collections.games(collection.id) });
        void queryClient.invalidateQueries({ queryKey: qk.collections.detail(collection.id) });
        void queryClient.invalidateQueries({ queryKey: qk.collections.root });
        toast({ title: t("Removed from the shelf"), description: game.title });
      } catch (cause) {
        fail(t("Could not remove the game"), cause);
      }
    },
    [confirm, queryClient, toast, fail],
  );

  return { create, rename, remove, copy, removeGame };
}

/* ------------------------------ the shelf list ---------------------------- */

export function CollectionsScreen() {
  const { nav, setBackdrop } = useConsole();
  const active = useScreenActive();
  const actions = useCollectionActions();
  const list = useQuery({ queryKey: qk.collections.root, queryFn: () => api.listCollections() });

  const own = useMemo(() => (list.data ?? []).filter((collection) => collection.owned), [list.data]);
  const shared = useMemo(() => (list.data ?? []).filter((collection) => !collection.owned), [list.data]);
  const empty = !list.isPending && !list.isError && own.length === 0 && shared.length === 0;
  // The legend names what A does under the ring: open a shelf, or press a button.
  const [onShelf, setOnShelf] = useState(false);

  useEffect(() => {
    if (active) setBackdrop(null);
  }, [active, setBackdrop]);

  const open = useCallback(
    (collection: Collection) => nav.go(consolePathFor("collection", { collectionId: collection.id })),
    [nav],
  );

  return (
    <Screen id="collections" aria-label={t("Collections")} confirmLabel={onShelf ? t("Open") : undefined}>
      {list.isPending ? (
        <div className="cx-empty">
          <Spinner label={t("Loading")} />
        </div>
      ) : list.isError ? (
        <EmptyState icon={<LayoutGrid aria-hidden="true" />} title={t("Could not load your collections")} message={errorMessage(list.error)}>
          <Button variant="primary" size="lg" autoFocus onPress={() => void list.refetch()}>
            {t("Try again")}
          </Button>
        </EmptyState>
      ) : empty ? (
        <EmptyState
          icon={<LayoutGrid aria-hidden="true" />}
          title={t("No shelves yet")}
          message={t("A collection is a shelf of games you pick: a co-op night, a backlog, the ones to show a friend.")}
        >
          <Button variant="primary" size="lg" autoFocus icon={<Plus aria-hidden="true" />} onPress={() => void actions.create()} data-testid="collections-create">
            {t("New collection")}
          </Button>
        </EmptyState>
      ) : (
        <div className="cx-lib-frame" onFocus={(event) => setOnShelf(event.target instanceof Element && event.target.closest(".cx-shelf") !== null)}>
          {/* The heading stays put: the shelves slide under it. */}
          <header className="cx-lib-head cx-coll-top">
            <div className="cx-lib-heading">
              <h1 className="cx-page-title">{t("Collections")}</h1>
              <p className="cx-page-sub">
                {[
                  tn(own.length, "1 shelf of yours", "{count} shelves of yours"),
                  shared.length > 0 ? tn(shared.length, "1 shared with you", "{count} shared with you") : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <div className="cx-page-tools">
              <Button icon={<Plus aria-hidden="true" />} onPress={() => void actions.create()} data-testid="collections-create">
                {t("New collection")}
              </Button>
            </div>
          </header>
          <Scroller axis="y" className="cx-coll-scroller">
            {own.length > 0 && <Shelves title={shared.length > 0 ? t("Yours") : null} collections={own} lead onOpen={open} />}
            {shared.length > 0 && <Shelves title={t("Shared with you")} collections={shared} lead={own.length === 0} onOpen={open} />}
          </Scroller>
        </div>
      )}
    </Screen>
  );
}

function Shelves({
  title,
  collections,
  lead,
  onOpen,
}: {
  title: string | null;
  collections: readonly Collection[];
  /** The first tile of this group is where the screen opens. */
  lead: boolean;
  onOpen: (collection: Collection) => void;
}) {
  return (
    <section className="cx-coll-group">
      {title && (
        <h2 className="cx-section-title">
          {title}
        </h2>
      )}
      <div className="cx-coll-grid">
        {collections.map((collection, index) => (
          <ShelfTile key={collection.id} collection={collection} autoFocus={lead && index === 0} onOpen={onOpen} />
        ))}
      </div>
    </section>
  );
}

const ShelfTile = memo(function ShelfTile({
  collection,
  autoFocus,
  onOpen,
}: {
  collection: Collection;
  autoFocus: boolean;
  onOpen: (collection: Collection) => void;
}) {
  // The first covers of the shelf. A smart shelf has no stored count until
  // its rules ran, so the preview also tells how many games it holds.
  const preview = useQuery({
    queryKey: [...qk.collections.games(collection.id), "preview"],
    queryFn: () => api.collectionGames(collection.id, 1, PREVIEW_COVERS),
    staleTime: 60_000,
  });
  const covers = preview.data?.items ?? [];
  const count = collection.kind === "smart" ? (preview.data?.total ?? collection.gameCount) : collection.gameCount;
  return (
    <Focusable
      className="cx-shelf"
      data-cx-snap=""
      data-testid={`collection-${collection.id}`}
      autoFocus={autoFocus}
      aria-label={collection.name}
      onPress={() => onOpen(collection)}
    >
      <span className="cx-shelf-covers" aria-hidden="true">
        {Array.from({ length: PREVIEW_COVERS }, (_, index) => {
          const game = covers[index];
          return (
            <span className="cx-shelf-cover" key={index} data-empty={game ? undefined : "true"}>
              {game && <ArtPlate title={game.title} artUrl={game.coverUrl} fallbackUrls={[game.backgroundUrl]} className="cx-shelf-plate" />}
            </span>
          );
        })}
      </span>
      <span className="cx-shelf-copy">
        <span className="cx-shelf-name">{collection.name}</span>
        <span className="cx-shelf-meta">
          {collection.kind === "smart" && <Sparkles aria-hidden="true" />}
          {[
            tn(count, "1 game", "{count} games"),
            collection.kind === "smart" ? t("Smart") : null,
            collection.owned ? null : t("By {name}", { name: ownerName(collection) }),
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </span>
    </Focusable>
  );
});

/* -------------------------------- one shelf ------------------------------- */

export function CollectionScreen({ collectionId }: { collectionId: number }) {
  const { nav, setBackdrop, cue } = useConsole();
  const active = useScreenActive();
  const actions = useCollectionActions();
  const installed = useIdSet(useInstalledMap());
  const updates = useIdSet(useUpdateMap());

  const collection = useQuery({
    queryKey: qk.collections.detail(collectionId),
    queryFn: () => api.getCollection(collectionId),
  });
  const pages = useInfiniteQuery({
    queryKey: [...qk.collections.games(collectionId), "pages"],
    queryFn: ({ pageParam }) => api.collectionGames(collectionId, pageParam, LIBRARY_PAGE_SIZE),
    initialPageParam: 1,
    getNextPageParam: (lastPage, all) => nextLibraryPage(lastPage, all.length),
  });
  const flat = useMemo(() => flattenLibraryPages(pages.data?.pages ?? []), [pages.data]);
  const games = flat.items;
  const existing = useMemo(() => new Set(games.map((game) => game.id)), [games]);

  const { hasNextPage, isFetchingNextPage, fetchNextPage } = pages;
  const pagesFailed = pages.isError;
  const onNearEnd = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage && !pagesFailed) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, pagesFailed, fetchNextPage]);

  const gridRef = useRef<GameGridHandle>(null);
  const [focused, setFocused] = useState<GameSummary | null>(null);
  const [inGrid, setInGrid] = useState(false);
  const [adding, setAdding] = useState(false);
  const markOpener = useOpener(adding);
  const openPicker = () => {
    markOpener();
    cue("openGroup");
    setAdding(true);
  };
  const onFocusGame = useCallback((game: GameSummary) => setFocused(game), []);
  const onFrameFocus = useCallback((event: React.FocusEvent<HTMLDivElement>) => {
    const target = event.target;
    setInGrid(target instanceof Element && target.closest("[data-cx-grid]") !== null);
  }, []);

  const artGame = focused && existing.has(focused.id) ? focused : (games[0] ?? null);
  const artTitle = artGame?.title ?? null;
  const artUrl = artGame ? (artGame.backgroundUrl ?? artGame.coverUrl ?? null) : null;
  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => setBackdrop(artTitle === null ? null : { title: artTitle, url: artUrl }), 180);
    return () => window.clearTimeout(timer);
  }, [active, artTitle, artUrl, setBackdrop]);

  const open = useCallback((game: GameSummary) => nav.go(consolePathFor("game", { gameId: game.id })), [nav]);
  const caption = useCallback((game: GameSummary) => tileCaption("title", game), []);

  const data = collection.data;
  const editable = Boolean(data?.owned && data.kind === "manual");
  const target = inGrid && focused && existing.has(focused.id) ? focused : null;
  const count = data ? (data.kind === "smart" ? flat.total : Math.max(data.gameCount, flat.total)) : 0;

  const page = (direction: -1 | 1) => {
    if (gridRef.current?.page(direction)) cue("move");
  };

  return (
    <Screen
      id={`collection-${collectionId}`}
      aria-label={data?.name ?? t("Collection")}
      confirmLabel={inGrid ? t("Details") : undefined}
      shortcuts={{
        x: data && editable && target ? { label: t("Remove"), run: () => void actions.removeGame(data, target) } : null,
        lt: games.length > 0 ? { label: t("Page"), run: () => page(-1), repeat: true } : null,
        rt: games.length > 0 ? { label: t("Page"), run: () => page(1), repeat: true } : null,
      }}
    >
      <div className="cx-lib-frame" onFocus={onFrameFocus}>
        {collection.isPending ? (
          <div className="cx-empty">
            <Spinner label={t("Loading")} />
          </div>
        ) : collection.isError || !data ? (
          <EmptyState
            icon={<LayoutGrid aria-hidden="true" />}
            title={t("That shelf didn’t load")}
            message={t("It is private, it no longer exists, or the server did not answer.")}
          >
            <Button variant="primary" size="lg" autoFocus onPress={() => void collection.refetch()}>
              {t("Try again")}
            </Button>
            <Button size="lg" onPress={() => nav.back()}>
              {t("All collections")}
            </Button>
          </EmptyState>
        ) : (
          <Scroller axis="y" align="start" className="cx-lib-scroller">
            <div className="cx-lib-sheet" data-cx-snap="">
              <header className="cx-coll-head">
                <p className="cx-hero-eyebrow">{data.kind === "smart" ? t("Smart collection") : t("Collection")}</p>
                <h1 className="cx-page-title cx-coll-title" data-testid="collection-title">
                  {data.name}
                </h1>
                <MetaLine
                  items={[
                    tn(count, "1 game", "{count} games"),
                    data.owned ? t("Yours") : t("By {name}", { name: ownerName(data) }),
                    visibilityLabel(data),
                  ]}
                />
                {data.description && <p className="cx-coll-description">{data.description}</p>}
                {data.kind === "smart" && (
                  <p className="cx-coll-rules">
                    <Tag icon={<Sparkles aria-hidden="true" />}>{data.rules.match === "all" ? t("All must match") : t("Any can match")}</Tag>
                    <span>{rulesSummary(data.rules)}</span>
                  </p>
                )}
                <div className="cx-coll-actions" data-cx-group="">
                  {data.owned ? (
                    <>
                      {data.kind === "manual" && (
                        <Button
                          variant={games.length === 0 ? "primary" : "secondary"}
                          autoFocus={!pages.isPending && games.length === 0}
                          icon={<Plus aria-hidden="true" />}
                          onPress={openPicker}
                          data-testid="collection-add-games"
                        >
                          {t("Add games")}
                        </Button>
                      )}
                      <Button
                        autoFocus={!pages.isPending && games.length === 0 && data.kind !== "manual"}
                        icon={<Pencil aria-hidden="true" />}
                        onPress={() => void actions.rename(data)}
                        data-testid="collection-rename"
                      >
                        {t("Rename")}
                      </Button>
                      <Button variant="danger" icon={<Trash2 aria-hidden="true" />} onPress={() => void actions.remove(data)} data-testid="collection-delete">
                        {t("Delete")}
                      </Button>
                    </>
                  ) : (
                    <Button
                      autoFocus={!pages.isPending && games.length === 0}
                      icon={<Copy aria-hidden="true" />}
                      onPress={() => void actions.copy(data)}
                      data-testid="collection-copy"
                    >
                      {t("Copy to my collections")}
                    </Button>
                  )}
                </div>
              </header>

              {pages.isPending ? (
                <div className="cx-empty cx-lib-empty">
                  <Spinner label={t("Loading")} />
                </div>
              ) : pages.isError && games.length === 0 ? (
                <div className="cx-lib-empty">
                  <EmptyState title={t("The games didn’t load")} message={errorMessage(pages.error)}>
                    <Button onPress={() => void pages.refetch()}>{t("Try again")}</Button>
                  </EmptyState>
                </div>
              ) : games.length === 0 ? (
                <div className="cx-lib-empty">
                  <EmptyState
                    icon={<LayoutGrid aria-hidden="true" />}
                    title={data.kind === "smart" ? t("Nothing matches yet") : t("This shelf is empty")}
                    message={
                      data.kind === "smart"
                        ? t("No game in the library satisfies every rule right now. Loosen one, or add more games.")
                        : data.owned
                          ? t("Add games and they will appear here.")
                          : t("The owner has not added anything yet.")
                    }
                  />
                </div>
              ) : (
                <GameGrid
                  games={games}
                  installed={installed}
                  updates={updates}
                  autoFocus
                  caption={caption}
                  onOpen={open}
                  onFocusGame={onFocusGame}
                  onNearEnd={onNearEnd}
                  handleRef={gridRef}
                  aria-label={t("Games")}
                />
              )}
              {games.length > 0 && isFetchingNextPage && (
                <div className="cx-lib-more">
                  <Spinner label={t("Loading more games")} />
                </div>
              )}
            </div>
          </Scroller>
        )}
      </div>
      {adding && data && <AddGamesPicker collection={data} existing={existing} onClose={() => setAdding(false)} />}
    </Screen>
  );
}

import type { ReactNode } from "react";
import type { ConsoleLocation } from "@/lib/console/routes";
import { CollectionScreen, CollectionsScreen } from "./collections";
import { DownloadsScreen } from "./downloads";
import { GameScreen } from "./game";
import { HomeScreen } from "./home";
import { LibraryScreen } from "./library";
import { NotificationsScreen } from "./notifications";
import { SearchScreen } from "./search";
import { SettingsScreen } from "./settings";

/** The screen for a Console location. The shell keeps each one alive in its stack. */
export function renderConsoleScreen(location: ConsoleLocation): ReactNode {
  switch (location.surface) {
    case "home":
    case "power":
      return <HomeScreen />;
    case "library":
      return <LibraryScreen />;
    case "downloads":
      return <DownloadsScreen />;
    case "notifications":
      return <NotificationsScreen />;
    case "settings":
      return <SettingsScreen section={location.section} />;
    case "game":
      return location.gameId === null ? <HomeScreen /> : <GameScreen gameId={location.gameId} />;
    case "search":
      return <SearchScreen />;
    case "collections":
      return <CollectionsScreen />;
    case "collection":
      return location.collectionId === null ? <CollectionsScreen /> : <CollectionScreen collectionId={location.collectionId} />;
  }
}

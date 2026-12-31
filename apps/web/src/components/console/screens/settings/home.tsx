import { RotateCcw } from "lucide-react";
import { t } from "@/lib/i18n";
import { useConsole } from "../../core/context";
import type { HomeRailId } from "../../data/home-rails";
import {
  HOME_RAIL_IDS,
  canHideHomeRail,
  isDefaultHomePrefs,
  resetHomePrefs,
  setHomeArtworkWall,
  setHomeRailShown,
  setHomeStart,
  useHomePrefs,
  type HomeStart,
} from "../../data/settings-home";
import { ChoiceRow, Row, Section, ToggleRow } from "../../ui/controls";

/* --------------------------------------------------------------------------
   Home: which rails the Home screen shows, where the Console opens, and the
   artwork wall behind the rails. Stored on this device (`ludex.console.home`).
   -------------------------------------------------------------------------- */

function railLabel(id: HomeRailId): string {
  switch (id) {
    case "continue":
      return t("Continue playing");
    case "installed":
      return t("Installed");
    case "favourites":
      return t("Favourites");
    case "updates":
      return t("Updates available");
    case "library":
      return t("Ready to install");
  }
}

function railAbout(id: HomeRailId): string {
  switch (id) {
    case "continue":
      return t("The games you played last, most recent first.");
    case "installed":
      return t("Everything installed on this device.");
    case "favourites":
      return t("The games you marked as favourites.");
    case "updates":
      return t("Installed games with a newer version on the server.");
    case "library":
      return t("Games from the library that are not on this device yet.");
  }
}

export function HomeSection() {
  const { confirm, toast } = useConsole();
  const prefs = useHomePrefs();

  return (
    <>
      <Section title={t("Rows on Home")} description={t("A row with nothing in it is never drawn, whatever is chosen here.")}>
        {HOME_RAIL_IDS.map((id) => {
          const shown = prefs.rails[id];
          const locked = shown && !canHideHomeRail(prefs, id);
          return (
            <ToggleRow
              key={id}
              label={railLabel(id)}
              detail={railAbout(id)}
              checked={shown}
              disabled={locked}
              reason={t("Home needs at least one row.")}
              onChange={(next) => setHomeRailShown(id, next)}
              data-testid={`settings-home-rail-${id}`}
            />
          );
        })}
      </Section>

      <Section title={t("Opening the Console")}>
        <ChoiceRow<HomeStart>
          label={t("Start on")}
          detail={t("The first screen when the Console opens.")}
          value={prefs.startOn}
          options={[
            { value: "home", label: t("Home"), detail: t("Your rows, starting with what you played last.") },
            { value: "library", label: t("Library"), detail: t("Every game, as a wall of covers.") },
          ]}
          onChange={setHomeStart}
          data-testid="settings-home-start"
        />
        <ToggleRow
          label={t("Artwork wall on Home")}
          detail={t("The art of the game under the ring fills the screen behind the rows.")}
          checked={prefs.artworkWall}
          onChange={setHomeArtworkWall}
          data-testid="settings-home-wall"
        />
      </Section>

      <Section>
        <Row
          icon={<RotateCcw aria-hidden="true" />}
          label={t("Reset Home")}
          detail={t("Every row shown, start on Home, artwork wall on.")}
          disabled={isDefaultHomePrefs(prefs)}
          reason={t("Home already uses the defaults.")}
          onPress={() =>
            void confirm({ title: t("Reset Home"), message: t("Every row shown, start on Home, artwork wall on."), confirmLabel: t("Reset") }).then(
              (accepted) => {
                if (!accepted) return;
                resetHomePrefs();
                toast({ title: t("Home reset"), tone: "success" });
              },
            )
          }
          data-testid="settings-home-reset"
        />
      </Section>
    </>
  );
}

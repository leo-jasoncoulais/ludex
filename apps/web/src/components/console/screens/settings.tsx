import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type FocusEvent } from "react";
import { Download, Gamepad2, House, Info, LibraryBig, Monitor, SlidersHorizontal, Volume2 } from "lucide-react";
import { t } from "@/lib/i18n";
import { consolePathFor } from "@/lib/console/routes";
import { useConsole, useScreenActive } from "../core/context";
import { FOCUSABLE_SELECTOR, focusElement } from "../core/focus";
import type { Hint } from "../core/legend";
import type { Direction } from "../core/spatial";
import { SETTINGS_SECTION_IDS, resolveSettingsSection, type SettingsSectionId } from "../data/settings-model";
import { TopBar } from "../shell/top-bar";
import { Focusable, Screen, Scroller } from "../ui/scope";
import { AudioSection } from "./settings/audio";
import { ControllersSection } from "./settings/controllers";
import { DisplaySection } from "./settings/display";
import { DownloadsSection } from "./settings/downloads";
import { GeneralSection } from "./settings/general";
import { HomeSection } from "./settings/home";
import { LibrarySection } from "./settings/library";
import { takeResumeRows } from "./settings/parts";
import { SystemSection } from "./settings/system";

/* --------------------------------------------------------------------------
   Settings.

   Two panes, one rule each. The list on the left names the eight sections and
   the pane on the right always shows the one under the ring, so browsing the
   list is browsing the settings. Right (or A) steps into the rows; B steps
   back to the list, and B on the list goes Home. Nothing is ever "applied":
   a row changes the moment it is pressed, through the store the desktop app
   uses.
   -------------------------------------------------------------------------- */

interface SectionMeta {
  icon: ComponentType<{ "aria-hidden"?: "true" }>;
  title: () => string;
  about: () => string;
  body: ComponentType;
}

const SECTIONS: Record<SettingsSectionId, SectionMeta> = {
  general: {
    icon: SlidersHorizontal,
    title: () => t("General"),
    about: () => t("Language, how Ludex starts on this device, and what follows your account."),
    body: GeneralSection,
  },
  display: {
    icon: Monitor,
    title: () => t("Display"),
    about: () => t("Size, safe area, motion, colours and how the picture is rendered."),
    body: DisplaySection,
  },
  audio: {
    icon: Volume2,
    title: () => t("Audio"),
    about: () => t("Where sound plays, how loud, and the sounds of the interface."),
    body: AudioSection,
  },
  controllers: {
    icon: Gamepad2,
    title: () => t("Controllers"),
    about: () => t("The controller in your hands: layout, button glyphs and vibration."),
    body: ControllersSection,
  },
  library: {
    icon: LibraryBig,
    title: () => t("Library"),
    about: () => t("Where games live on this device, and the scan that finds new ones on the server."),
    body: LibrarySection,
  },
  home: {
    icon: House,
    title: () => t("Home"),
    about: () => t("What the Home screen shows, and where the Console opens."),
    body: HomeSection,
  },
  downloads: {
    icon: Download,
    title: () => t("Downloads"),
    about: () => t("Speed, what is kept after an install, and how transfers recover."),
    body: DownloadsSection,
  },
  system: {
    icon: Info,
    title: () => t("System"),
    about: () => t("This version, updates, the server, your account and leaving the Console."),
    body: SystemSection,
  },
};

/** What the control under the ring does, for the legend. */
interface RingInfo {
  zone: "top" | "list" | "rows";
  /** A legend verb; `null` when A does nothing here. */
  verb: string | null;
  /** Left and right change the value. */
  adjust: boolean;
  /** Draw the safe-area corner marks. */
  guides: boolean;
}

const START: RingInfo = { zone: "list", verb: "open", adjust: false, guides: false };

function verbLabel(verb: string | null): string | null {
  switch (verb) {
    case null:
      return null;
    case "open":
      return t("Open");
    case "change":
      return t("Change");
    case "on":
      return t("Turn on");
    case "off":
      return t("Turn off");
    case "play":
      return t("Play");
    case "edit":
      return t("Edit");
    case "add":
      return t("Add");
    case "why":
      return t("Why?");
    default:
      return t("Select");
  }
}

function describeRow(element: HTMLElement): Pick<RingInfo, "verb" | "adjust" | "guides"> {
  const guides = element.hasAttribute("data-safe-guides");
  if (element.getAttribute("aria-disabled") === "true") return { verb: "why", adjust: false, guides };
  const role = element.getAttribute("role");
  if (role === "slider") return { verb: null, adjust: true, guides };
  if (role === "switch") return { verb: element.getAttribute("aria-checked") === "true" ? "off" : "on", adjust: false, guides };
  if (element.dataset.verb) return { verb: element.dataset.verb, adjust: false, guides };
  const kind = element.dataset.kind;
  if (kind === "info") return { verb: null, adjust: false, guides };
  return { verb: kind === "nav" ? "change" : "run", adjust: false, guides };
}

function sameRing(a: RingInfo, b: RingInfo): boolean {
  return a.zone === b.zone && a.verb === b.verb && a.adjust === b.adjust && a.guides === b.guides;
}

export function SettingsScreen({ section }: { section: string | null }) {
  const { nav, cue, setBackdrop } = useConsole();
  const active = useScreenActive();

  // The URL names the section; a link from another screen changes it under us.
  const [seen, setSeen] = useState(section);
  const [current, setCurrent] = useState<SettingsSectionId>(() => resolveSettingsSection(section));
  if (seen !== section) {
    setSeen(section);
    const linked = resolveSettingsSection(section);
    if (linked !== current) setCurrent(linked);
  }

  const listRef = useRef<HTMLDivElement>(null);
  const paneRef = useRef<HTMLDivElement>(null);
  /** The row that last had the ring in the section on screen. */
  const lastRow = useRef<HTMLElement | null>(null);
  /** A direction was just pressed: the next focus is the player's, not a restore. */
  const moved = useRef(false);
  /** Step into the rows once the section that was pressed is on screen. */
  const enterAfterRender = useRef(false);
  const [ring, setRing] = useState<RingInfo>(START);
  /** Where the ring is, and where it was before it went up to the top bar. */
  const zoneRef = useRef<RingInfo["zone"]>("list");
  const below = useRef<"list" | "rows">("list");

  // Settings is a calm page: no artwork behind the rows.
  useEffect(() => {
    if (active) setBackdrop(null);
  }, [active, setBackdrop]);

  const select = useCallback(
    (id: SettingsSectionId) => {
      lastRow.current = null;
      setCurrent(id);
      nav.replace(consolePathFor("settings", { section: id }));
    },
    [nav],
  );

  const listItem = (id: SettingsSectionId): HTMLElement | null =>
    listRef.current?.querySelector<HTMLElement>(`[data-section="${id}"]`) ?? null;

  const focusList = () => {
    focusElement(listItem(current));
  };

  const enterRows = (): boolean => {
    const pane = paneRef.current;
    if (!pane) return false;
    const remembered = lastRow.current;
    const target = remembered && pane.contains(remembered) ? remembered : pane.querySelector<HTMLElement>(FOCUSABLE_SELECTOR);
    return focusElement(target);
  };

  useLayoutEffect(() => {
    // A row that links to another section (Downloads -> Library) takes the
    // ring with it: the player was in the rows and stays in the rows.
    const linkedFromRows = zoneRef.current === "rows" && !paneRef.current?.contains(document.activeElement);
    if (!enterAfterRender.current && !linkedFromRows) return;
    enterAfterRender.current = false;
    enterRows();
    // Runs once the section's rows exist.
     
  }, [current]);

  // Back from a language change: the ring returns to the rows it was in.
  useLayoutEffect(() => {
    if (takeResumeRows()) enterRows();
     
  }, []);

  // A link changed the section while the ring rested on another list entry:
  // the ring follows the section, never the other way round.
  useEffect(() => {
    if (!active) return;
    const focused = document.activeElement;
    if (!(focused instanceof HTMLElement) || !listRef.current?.contains(focused)) return;
    if (focused.dataset.section !== current) focusElement(listItem(current), { instant: true });
     
  }, [current, active]);

  const readRing = (element: HTMLElement | null) => {
    if (!element) return;
    const zone: RingInfo["zone"] = listRef.current?.contains(element) ? "list" : paneRef.current?.contains(element) ? "rows" : "top";
    zoneRef.current = zone;
    if (zone !== "top") below.current = zone;
    const next: RingInfo =
      zone === "rows"
        ? { zone, ...describeRow(element) }
        : { zone, verb: zone === "list" ? "open" : "run", adjust: false, guides: false };
    setRing((previous) => (sameRing(previous, next) ? previous : next));
  };

  const onFocus = (event: FocusEvent<HTMLDivElement>) => {
    const target = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>(FOCUSABLE_SELECTOR) : null;
    if (!target) return;
    if (paneRef.current?.contains(target)) lastRow.current = target;
    if (moved.current && listRef.current?.contains(target)) {
      const id = target.dataset.section as SettingsSectionId | undefined;
      if (id && id !== current) select(id);
    }
    readRing(target);
  };

  // A press can change the row under the ring without moving it (a switch
  // flips, a row unlocks), sometimes a moment later when the value comes back
  // from the device. Watch the rows so the legend never lags behind them.
  const rootRef = useRef<HTMLDivElement>(null);
  const readRingRef = useRef(readRing);
  readRingRef.current = readRing;
  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(() => {
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && root.contains(focused) && focused.matches(FOCUSABLE_SELECTOR)) {
        readRingRef.current(focused);
      }
    });
    observer.observe(root, {
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-checked", "aria-disabled", "data-verb", "data-kind", "role"],
    });
    return () => observer.disconnect();
  }, []);

  const onMove = (direction: Direction): boolean => {
    moved.current = true;
    queueMicrotask(() => {
      moved.current = false;
    });
    const focused = document.activeElement;
    if (!(focused instanceof HTMLElement)) return false;
    const isLast = (root: HTMLElement | null) => {
      const all = root?.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
      return Boolean(all && all[all.length - 1] === focused);
    };
    if (listRef.current?.contains(focused)) {
      if (direction === "right") {
        if (enterRows()) cue("move");
        return true;
      }
      // The list is a column: nothing lies left of it or under its last entry.
      if (direction === "left") return true;
      if (direction === "down") return isLast(listRef.current);
      return false;
    }
    if (paneRef.current?.contains(focused)) {
      const stepper = focused.getAttribute("role") === "slider" && focused.getAttribute("aria-disabled") !== "true";
      if (direction === "left") {
        if (stepper) return false;
        focusList();
        cue("move");
        return true;
      }
      if (direction === "right") return !stepper;
      if (direction === "down") return isLast(paneRef.current);
      return false;
    }
    // The top bar: Down returns to the pane the ring left, not to whatever
    // happens to sit under the tab.
    if (direction === "down") {
      if (below.current === "rows" ? enterRows() : focusElement(listItem(current))) cue("move");
      return true;
    }
    return false;
  };

  const meta = SECTIONS[current];
  const Body = meta.body;
  const inRows = ring.zone === "rows";
  const hints: readonly Hint[] | undefined = inRows && ring.adjust ? [{ keys: "dpad", label: t("Adjust") }] : undefined;

  return (
    <Screen
      id="settings"
      aria-label={t("Settings")}
      onBack={inRows ? focusList : undefined}
      backLabel={inRows ? t("Sections") : undefined}
      confirmLabel={ring.zone === "top" ? undefined : verbLabel(ring.verb)}
      hints={hints}
      onMove={onMove}
    >
      <div className="cx-settings" ref={rootRef} onFocus={onFocus} data-zone={ring.zone}>
        <TopBar />
        <div className="cx-settings-body">
          <nav className="cx-settings-list" ref={listRef} aria-label={t("Sections")} data-cx-group="">
            <h1 className="cx-settings-heading">{t("Settings")}</h1>
            {SETTINGS_SECTION_IDS.map((id) => {
              const Icon = SECTIONS[id].icon;
              const on = id === current;
              return (
                <Focusable
                  key={id}
                  className="cx-settings-tab"
                  data-section={id}
                  data-current={on ? "true" : undefined}
                  aria-current={on ? "true" : undefined}
                  data-cx-entry={on ? "" : undefined}
                  autoFocus={on}
                  data-testid={`settings-tab-${id}`}
                  onPress={() => {
                    if (on) {
                      enterRows();
                      return;
                    }
                    enterAfterRender.current = true;
                    select(id);
                  }}
                >
                  <Icon aria-hidden="true" />
                  <span className="cx-settings-tab-label">{SECTIONS[id].title()}</span>
                </Focusable>
              );
            })}
          </nav>
          <section className="cx-settings-pane" ref={paneRef} aria-label={meta.title()} data-testid={`settings-pane-${current}`}>
            {/* Keyed so a new section enters from the top and replays its entrance. */}
            <div className="cx-settings-pane-inner" key={current}>
              <header className="cx-settings-head">
                <h2 className="cx-settings-title">{meta.title()}</h2>
                <p className="cx-settings-about">{meta.about()}</p>
              </header>
              <Scroller axis="y" className="cx-column cx-settings-rows">
                <Body />
              </Scroller>
            </div>
          </section>
        </div>
      </div>
      {ring.guides && active && (
        <div className="cx-safe-guide" aria-hidden="true" data-testid="settings-safe-guides">
          <span data-corner="tl" />
          <span data-corner="tr" />
          <span data-corner="bl" />
          <span data-corner="br" />
        </div>
      )}
    </Screen>
  );
}

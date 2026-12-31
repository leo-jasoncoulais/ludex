import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { RotateCcw } from "lucide-react";
import { t } from "@/lib/i18n";
import { MOTION_MODES, type MotionMode } from "@/lib/motion-preference";
import { isNative, native } from "@/lib/native";
import { qk } from "@/lib/query-keys";
import { useWindowPolicy } from "@/lib/window-policy";
import { UI_SCALES, UNDERSCANS, stepValue, uiScaleLabel, underscanLabel, useConsoleDisplay } from "@/lib/console/display";
import { bigPictureFullscreenPlan } from "@/lib/console/fullscreen";
import {
  consoleAccentLabel,
  consoleCornersLabel,
  consoleDensityLabel,
  consoleMotionLabel,
  consoleRoomLabel,
  consoleWallLabel,
} from "@/lib/console/labels";
import { useConsoleRoom } from "@/lib/console/use-console-room";
import { otherModeTheme, useSettings } from "@/state/settings";
import {
  CONSOLE_ACCENT_SOURCES,
  CONSOLE_CORNERS,
  CONSOLE_DENSITIES,
  CONSOLE_ROOMS,
  CONSOLE_WALLS,
  resetConsoleRoom,
  withConsoleRoom,
  type ConsoleRoom,
} from "@/theme/console-room";
import { BUILTIN_THEMES } from "@/theme/registry";
import { customThemeId } from "@/theme/storage";
import type { ThemeMode, ThemeSelection } from "@/theme/types";
import { useConsole } from "../../core/context";
import type { ChoiceOption } from "../../core/context";
import { ChoiceRow, Row, Section, StepperRow, ToggleRow } from "../../ui/controls";
import { InfoRow, attempt } from "./parts";
import { useDeviceSettings } from "./use-device-settings";

/* --------------------------------------------------------------------------
   Display: how large the Console is drawn, how it moves, its colours, and how
   the picture reaches the screen.
   -------------------------------------------------------------------------- */

function roomAbout(room: ConsoleRoom): string {
  switch (room) {
    case "night":
      return t("Warm charcoal with the artwork wall, for a dark living room.");
    case "projector":
      return t("Pure black and thicker lines, for a long throw or a bright room.");
    case "daylight":
      return t("Paper and ink with flat panels, for daytime.");
    case "arcade":
      return t("Hard edges and dense covers, for the fun of it.");
  }
}

function motionAbout(mode: MotionMode): string {
  switch (mode) {
    case "full":
      return t("Every transition plays.");
    case "calm":
      return t("Short fades only, nothing travels.");
    case "off":
      return t("Everything lands instantly.");
  }
}

function modeLabel(mode: ThemeMode): string {
  return mode === "dark" ? t("Dark") : t("Light");
}

/**
 * The OS window. A console session owns its window (Rust decides), the desktop
 * app hands it to the Console, and a browser uses the Fullscreen API.
 */
function useFullscreen(): { on: boolean; reason: string | undefined; set: (next: boolean) => Promise<void> } {
  const { session } = useConsole();
  const policy = useWindowPolicy();
  const desktop = isNative();
  const [on, setOn] = useState(() => (desktop ? false : typeof document !== "undefined" && Boolean(document.fullscreenElement)));
  const alive = useRef(true);

  const read = useCallback(async () => {
    if (!desktop) {
      setOn(Boolean(document.fullscreenElement));
      return;
    }
    try {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      const value = await getCurrentWindow().isFullscreen();
      if (alive.current) setOn(value);
    } catch {
      /* an older desktop without the window API keeps the last known state */
    }
  }, [desktop]);

  useEffect(() => {
    alive.current = true;
    void read();
    if (desktop) {
      return () => {
        alive.current = false;
      };
    }
    const onChange = () => void read();
    document.addEventListener("fullscreenchange", onChange);
    return () => {
      alive.current = false;
      document.removeEventListener("fullscreenchange", onChange);
    };
  }, [desktop, read, policy]);

  const plan = bigPictureFullscreenPlan({
    native: desktop,
    policy,
    legacyConsoleReady: session.consoleMode !== null,
    legacyConsoleActive: session.consoleActive,
    legacyConsoleFullscreen: session.consoleMode?.fullscreen === true,
  });
  const reason = desktop
    ? plan === "native"
      ? t("The console session owns the window. Change “Fullscreen Console app” in General.")
      : plan === "wait"
        ? t("Reading the window state…")
        : undefined
    : typeof document !== "undefined" && document.fullscreenEnabled === false
      ? t("This browser does not allow fullscreen here.")
      : undefined;

  const set = useCallback(
    async (next: boolean) => {
      if (desktop) {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        await getCurrentWindow().setFullscreen(next);
      } else if (next) {
        await document.documentElement.requestFullscreen();
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
      await read();
    },
    [desktop, read],
  );

  return { on, reason, set };
}

export function DisplaySection() {
  const api = useConsole();
  const { confirm, toast } = api;
  const { display, setUiScale, setUnderscan } = useConsoleDisplay();
  const { theme, resolved, base, customThemes, setTheme, motion, setMotion } = useSettings();
  const [room, setRoom] = useConsoleRoom();
  const device = useDeviceSettings();
  const fullscreen = useFullscreen();
  /** The renderer the app was started with; a change only applies after a restart. */
  const startedWith = useRef<"auto" | "compatible" | null>(null);

  const graphics = useQuery({
    queryKey: qk.runtimeGraphics,
    queryFn: () => native.runtimeGraphicsInfo(),
    enabled: isNative(),
    staleTime: 5 * 60_000,
    retry: false,
  }).data;

  const graphicsMode = device.settings?.graphicsMode ?? "auto";
  if (startedWith.current === null && device.settings) startedWith.current = graphicsMode;
  const restartPending = startedWith.current !== null && startedWith.current !== graphicsMode;

  const scaleIndex = UI_SCALES.indexOf(display.uiScale);
  const safeIndex = UNDERSCANS.indexOf(display.underscan);

  const themeOptions: ChoiceOption<ThemeSelection>[] = [
    { value: "system", label: t("Follow the system"), detail: t("Light or dark, like the rest of this device.") },
    ...BUILTIN_THEMES.map((entry) => ({ value: entry.id as ThemeSelection, label: entry.label, detail: modeLabel(entry.mode) })),
    ...customThemes.map((entry) => ({
      value: customThemeId(entry.name, entry.tokens) as ThemeSelection,
      label: entry.name,
      detail: `${t("Imported")} · ${modeLabel(entry.mode)}`,
    })),
  ];

  const modeValue: "system" | ThemeMode = theme === "system" ? "system" : resolved;
  const setMode = (next: "system" | ThemeMode) => {
    if (next === "system") setTheme("system");
    else if (next === resolved) setTheme(base);
    else setTheme(otherModeTheme(resolved));
  };

  const restart = async () => {
    const accepted = await confirm({
      title: t("Restart Ludex"),
      message: t("Ludex closes and opens again. Downloads pick up where they stopped."),
      confirmLabel: t("Restart"),
    });
    if (accepted) await attempt(api, t("Could not restart Ludex"), () => native.restartApp());
  };

  const rendererFacts = graphics
    ? [
        { label: t("Renderer"), value: graphics.webkit ? `${graphics.webkit.soname.replace(/^lib/, "")} ${graphics.webkit.version}` : null },
        { label: t("Graphics card"), value: graphics.gpu ? `${graphics.gpu.vendor} · ${graphics.gpu.driver}` : null },
        { label: t("Display server"), value: graphics.env.sessionType },
        { label: t("DMABUF renderer"), value: graphics.env.dmabufRenderer === null ? t("On") : graphics.env.dmabufRenderer },
        { label: t("Compositing"), value: graphics.env.compositingMode },
      ].filter((fact): fact is { label: string; value: string } => Boolean(fact.value))
    : [];

  return (
    <>
      <Section title={t("Screen")}>
        <StepperRow
          label={t("UI scale")}
          detail={t("How large text and artwork are drawn.")}
          value={uiScaleLabel(display.uiScale)}
          canDecrease={scaleIndex > 0}
          canIncrease={scaleIndex < UI_SCALES.length - 1}
          onStep={(delta) => setUiScale(stepValue(UI_SCALES, display.uiScale, delta))}
          data-safe-guides=""
          data-testid="settings-ui-scale"
        />
        <StepperRow
          label={t("Safe area")}
          detail={t("Widen it until the four corner marks are fully visible.")}
          value={underscanLabel(display.underscan)}
          canDecrease={safeIndex > 0}
          canIncrease={safeIndex < UNDERSCANS.length - 1}
          onStep={(delta) => setUnderscan(stepValue(UNDERSCANS, display.underscan, delta))}
          data-safe-guides=""
          data-testid="settings-safe-area"
        />
        <ToggleRow
          label={t("Fullscreen")}
          detail={t("Fills the whole screen, without a window frame.")}
          checked={fullscreen.on}
          disabled={Boolean(fullscreen.reason)}
          reason={fullscreen.reason}
          onChange={(next) => void attempt(api, t("Fullscreen unavailable"), () => fullscreen.set(next))}
        />
      </Section>

      <Section title={t("Motion and colours")}>
        <ChoiceRow
          label={t("Motion")}
          detail={t("How much the interface moves.")}
          value={motion}
          options={MOTION_MODES.map((mode) => ({ value: mode, label: consoleMotionLabel(mode), detail: motionAbout(mode) }))}
          onChange={setMotion}
          data-testid="settings-motion"
        />
        <ChoiceRow
          label={t("Theme")}
          detail={t("The palette, shared with the desktop app on this device.")}
          value={theme}
          options={themeOptions}
          onChange={setTheme}
          data-testid="settings-theme"
        />
        <ChoiceRow
          label={t("Light or dark")}
          detail={t("Follow the system, or keep one whatever the time of day.")}
          value={modeValue}
          options={[
            { value: "system" as const, label: t("Follow the system") },
            { value: "dark" as const, label: t("Dark") },
            { value: "light" as const, label: t("Light") },
          ]}
          onChange={setMode}
        />
      </Section>

      <Section title={t("Console look")} description={t("A style sets the background, corners, spacing, sounds and vibration together. Change any of them after.")}>
        <ChoiceRow
          label={t("Style")}
          detail={roomAbout(room.room)}
          value={room.room}
          options={CONSOLE_ROOMS.map((value) => ({ value, label: consoleRoomLabel(value), detail: roomAbout(value) }))}
          onChange={(next) => setRoom(withConsoleRoom(room, next))}
          data-testid="settings-room"
        />
        <ChoiceRow
          label={t("Background")}
          detail={t("What shows behind the console.")}
          value={room.wall}
          options={CONSOLE_WALLS.map((value) => ({ value, label: consoleWallLabel(value) }))}
          onChange={(wall) => setRoom({ ...room, wall })}
        />
        <ChoiceRow
          label={t("Accent")}
          detail={t("The highlight colour for the ring and the controls.")}
          value={room.accent}
          options={CONSOLE_ACCENT_SOURCES.map((value) => ({ value, label: consoleAccentLabel(value) }))}
          onChange={(accent) => setRoom({ ...room, accent })}
        />
        <ChoiceRow
          label={t("Corners")}
          detail={t("How round the corners are.")}
          value={room.corners}
          options={CONSOLE_CORNERS.map((value) => ({ value, label: consoleCornersLabel(value) }))}
          onChange={(corners) => setRoom({ ...room, corners })}
        />
        <ChoiceRow
          label={t("Spacing")}
          detail={t("How much room each item gets.")}
          value={room.density}
          options={CONSOLE_DENSITIES.map((value) => ({ value, label: consoleDensityLabel(value) }))}
          onChange={(density) => setRoom({ ...room, density })}
        />
        <Row
          icon={<RotateCcw aria-hidden="true" />}
          label={t("Reset appearance")}
          detail={t("Back to the style's own background, corners, spacing, sounds and vibration.")}
          data-testid="settings-room-reset"
          onPress={() =>
            void confirm({
              title: t("Reset appearance"),
              message: t("The {style} style gets its own background, corners, spacing, sounds and vibration back.", {
                style: consoleRoomLabel(room.room),
              }),
              confirmLabel: t("Reset"),
            }).then((accepted) => {
              if (!accepted) return;
              setRoom(resetConsoleRoom(room));
              toast({ title: t("Appearance reset"), tone: "success" });
            })
          }
        />
      </Section>

      <Section title={t("Graphics")}>
        <ChoiceRow
          label={t("Graphics rendering")}
          detail={t("Try Compatible if the picture stays black or stutters. Applies after a restart.")}
          value={graphicsMode}
          options={[
            { value: "auto" as const, label: t("Auto"), detail: t("Hardware-accelerated rendering. The default.") },
            { value: "compatible" as const, label: t("Compatible"), detail: t("Turns the DMABUF renderer off. Slower, but works on more drivers.") },
          ]}
          disabled={Boolean(device.reason)}
          reason={device.reason}
          onChange={(next) => device.save({ graphicsMode: next })}
          data-testid="settings-graphics"
        />
        {rendererFacts.map((fact) => (
          <InfoRow key={fact.label} label={fact.label} value={fact.value} />
        ))}
        <Row
          icon={<RotateCcw aria-hidden="true" />}
          label={t("Restart Ludex")}
          detail={restartPending ? t("Restart to use the new graphics rendering.") : t("Closes Ludex and opens it again.")}
          value={restartPending ? t("Needed") : undefined}
          disabled={!isNative()}
          reason={t("Available in the desktop app.")}
          onPress={() => void restart()}
        />
      </Section>
    </>
  );
}

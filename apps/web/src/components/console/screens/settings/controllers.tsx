import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BatteryCharging, BatteryMedium, Gamepad2, RotateCcw, Vibrate } from "lucide-react";
import { api as server } from "@/lib/api";
import { sourceId } from "@/lib/controller-devices";
import { GLYPH_THEMES, identityLabel, type GlyphTheme } from "@/lib/controller-identity";
import { presetProfile } from "@/lib/controller-profiles";
import { t, tn } from "@/lib/i18n";
import { useInput } from "@/lib/input/input-provider";
import { qk } from "@/lib/query-keys";
import { pickActivePad, useConnectedPads, useControllerDevices } from "@/lib/use-controller-devices";
import { AUTO_PROFILE_ID, hapticsStrengthLabel, profileOptions, profileSummary, resolveProfileChoice } from "@/lib/console/controller";
import { useBigPicturePrefs } from "@/lib/console/use-controller-prefs";
import { useConsoleRoom } from "@/lib/console/use-console-room";
import { useConsole } from "../../core/context";
import { ChoiceRow, Row, Section, ToggleRow } from "../../ui/controls";
import { PadTest } from "./pad-test";
import { InfoRow } from "./parts";

/* --------------------------------------------------------------------------
   Controllers: the pad in the player's hands. Its layout (profile), the
   glyphs the legend draws, the A/B swap and the vibration all apply on the
   next press: the settings are stored per pad, on this device, exactly where
   the desktop controller manager stores them.
   -------------------------------------------------------------------------- */

function glyphThemeLabel(theme: GlyphTheme): string {
  switch (theme) {
    case "auto":
      return t("Automatic");
    case "xbox":
      return "Xbox";
    case "playstation":
      return "PlayStation";
    case "switch":
      return "Switch";
    case "steamdeck":
      return "Steam Deck";
    case "numbers":
      return t("Numbers");
  }
}

export function ControllersSection() {
  const { pad, session, toast } = useConsole();
  const input = useInput();
  const pads = useConnectedPads();
  const [devices, store] = useControllerDevices();
  const [prefs, updatePrefs] = useBigPicturePrefs();
  const [room, setRoom] = useConsoleRoom();
  const [testing, setTesting] = useState(false);

  const profiles = useQuery({
    queryKey: qk.controllerProfiles,
    queryFn: () => server.controllerProfiles(),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const fallback = useMemo(() => presetProfile("xbox"), []);
  const accountProfile = profiles.data?.global?.profile ?? fallback;
  const options = useMemo(() => profileOptions(profiles.data, accountProfile), [profiles.data, accountProfile]);

  const active = useMemo(() => pickActivePad(pads, devices.last), [pads, devices.last]);
  const entry = active ? (devices.pads[active.identity.fingerprint] ?? null) : null;
  // A profile pinned to this pad on the desktop wins over the Console's choice.
  const pinned = entry && entry.source.kind !== "auto" ? sourceId(entry.source) : null;
  const chosen = resolveProfileChoice(options, pinned ?? prefs.profileId ?? AUTO_PROFILE_ID, accountProfile);

  const noPad = t("No controller detected.");
  const vibrationOn = room.haptics !== "off";
  const canRumble = vibrationOn && pad.connected && chosen.profile.vibration !== false;
  const rumbleReason = !pad.connected
    ? noPad
    : !vibrationOn
      ? t("Vibration is off.")
      : t("This controller profile turns vibration off.");

  return (
    <>
      <Section title={t("Connected")}>
        {pads.length === 0 ? (
          <InfoRow
            icon={<Gamepad2 aria-hidden="true" />}
            label={t("No controller detected")}
            detail={t("Connect a controller and press a button to see it here.")}
            data-testid="settings-no-pad"
          />
        ) : (
          pads.map((item) => {
            const current = item.identity.fingerprint === active?.identity.fingerprint;
            const battery =
              current && session.padBattery
                ? session.padBattery
                : item.battery !== null
                  ? { level: item.battery, charging: item.charging }
                  : null;
            return (
              <InfoRow
                key={`${item.index}:${item.identity.fingerprint}`}
                icon={<Gamepad2 aria-hidden="true" />}
                label={identityLabel(item.identity)}
                detail={[
                  current ? t("In use") : t("Connected"),
                  item.mapping === "standard" ? null : t("Generic — remap if a button is wrong"),
                  tn(item.buttons, "1 button", "{count} buttons"),
                ]
                  .filter(Boolean)
                  .join(" · ")}
                value={
                  battery ? (
                    <span className="cx-settings-battery">
                      {battery.charging ? <BatteryCharging aria-hidden="true" /> : <BatteryMedium aria-hidden="true" />}
                      {battery.level}%
                    </span>
                  ) : undefined
                }
              />
            );
          })
        )}
      </Section>

      <Section title={t("Layout")}>
        <ChoiceRow
          label={t("Controller profile")}
          detail={t("How the buttons and sticks are read in the Console.")}
          value={chosen.id}
          options={options.map((option) => ({
            value: option.id,
            label: option.label,
            detail: option.kind === "preset" ? profileSummary(option.profile) : `${option.detail} · ${profileSummary(option.profile)}`,
          }))}
          onChange={(id) => {
            updatePrefs({ profileId: id === AUTO_PROFILE_ID ? null : id });
            // The Console's choice must be the one that applies: drop the pin.
            if (active && pinned) store.assign(active.identity, { source: { kind: "auto" } });
          }}
          data-testid="settings-pad-profile"
        />
        <ChoiceRow
          label={t("Button glyphs")}
          detail={t("The button names shown in the hints at the bottom of the screen.")}
          value={entry?.glyphTheme ?? "auto"}
          options={GLYPH_THEMES.map((theme) => ({ value: theme, label: glyphThemeLabel(theme) }))}
          disabled={!active}
          reason={noPad}
          onChange={(glyphTheme) => {
            if (active) store.assign(active.identity, { glyphTheme });
          }}
        />
        <ToggleRow
          label={t("Swap A and B")}
          detail={t("Confirm and Back trade places on this controller.")}
          checked={Boolean(entry?.swapAB)}
          disabled={!active}
          reason={noPad}
          onChange={(swapAB) => {
            if (active) store.assign(active.identity, { swapAB });
          }}
        />
        <Row
          icon={<RotateCcw aria-hidden="true" />}
          label={t("Reset to automatic")}
          detail={t("Forgets what was chosen for this controller.")}
          disabled={!active || !entry}
          reason={active ? t("This controller already uses the automatic setup.") : noPad}
          onPress={() => {
            if (!active) return;
            store.remove(active.identity.fingerprint);
            toast({ title: t("Controller reset"), tone: "success" });
          }}
        />
      </Section>

      <Section title={t("Vibration")}>
        <ToggleRow
          label={t("Vibration")}
          detail={t("A short rumble on launches, errors and the edges of a list.")}
          checked={vibrationOn}
          onChange={(next) => setRoom({ ...room, haptics: next ? "standard" : "off" })}
          data-testid="settings-vibration"
        />
        <ChoiceRow
          label={t("Vibration strength")}
          detail={t("How hard the controller rumbles.")}
          value={room.haptics}
          options={(["standard", "strong"] as const).map((value) => ({ value, label: hapticsStrengthLabel(value) }))}
          disabled={!vibrationOn}
          reason={t("Vibration is off.")}
          onChange={(haptics) => setRoom({ ...room, haptics })}
        />
        <Row
          icon={<Vibrate aria-hidden="true" />}
          data-verb="play"
          label={t("Test vibration")}
          detail={t("Rumbles once on the controller in use.")}
          disabled={!canRumble}
          reason={rumbleReason}
          onPress={() => input.pulse("launch")}
          data-testid="settings-vibration-test"
        />
      </Section>

      <Section title={t("Check")}>
        <Row
          kind="nav"
          data-verb="open"
          icon={<Gamepad2 aria-hidden="true" />}
          label={t("Button test")}
          detail={t("Press every button and move the sticks to see what the Console receives.")}
          onPress={() => setTesting(true)}
          data-testid="settings-pad-test"
        />
      </Section>
      {testing && <PadTest onClose={() => setTesting(false)} />}
    </>
  );
}

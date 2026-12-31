import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { qk } from "@/lib/query-keys";
import { presetProfile } from "@/lib/controller-profiles";
import { resolveProfileForPad } from "@/lib/controller-resolve";
import { identityLabel, type PadFamily } from "@/lib/controller-identity";
import { axisSamplesFor, pickActivePad, useConnectedPads, useControllerDevices } from "@/lib/use-controller-devices";
import { padFamily, withBigPictureDefaults } from "@/lib/console/controller";
import { useBigPicturePrefs } from "@/lib/console/use-controller-prefs";
import { useConsoleRoom } from "@/lib/console/use-console-room";
import { useAuth } from "@/state/auth";
import type { InputScopeOptions } from "@/lib/input/input-provider";
import type { ControllerProfile } from "@/lib/types";
import type { PadLike } from "@/lib/gamepad-core";

export interface ConsolePad {
  connected: boolean;
  /** The glyph family of the pad in the player's hands. */
  family: PadFamily;
  /** Human name of that pad, for the Controller settings. */
  name: string | null;
  profile: ControllerProfile;
  haptics: boolean;
  /** Options every Console input scope hands to the one pad loop. */
  scopeOptions: InputScopeOptions;
}

/**
 * Resolve the controller profile that drives the Console.
 *
 * The chain is the app's own (#51, #230): the pad's stored device entry, then
 * the console-wide choice, then the account profile, then the Xbox preset.
 * The Console only adds the inputs a profile leaves free (Start, Guide, the
 * triggers), so a remapped pad keeps navigating.
 */
export function useConsolePad(): ConsolePad {
  const [prefs] = useBigPicturePrefs();
  const [room] = useConsoleRoom();
  const { user } = useAuth();
  const profilesQuery = useQuery({
    queryKey: qk.controllerProfiles,
    queryFn: () => api.controllerProfiles(),
    staleTime: 5 * 60_000,
    retry: false,
    // The gates run this hook signed out; the presets below cover them.
    enabled: Boolean(user),
  });
  const fallback = useMemo(() => presetProfile("xbox"), []);
  const accountProfile = profilesQuery.data?.global?.profile ?? fallback;
  const pads = useConnectedPads();
  const [devices] = useControllerDevices();
  const activePad = useMemo(() => pickActivePad(pads, devices.last), [pads, devices.last]);
  const presets = profilesQuery.data?.presets;

  const resolution = useMemo(
    () =>
      resolveProfileForPad(activePad?.id ?? null, padFamily(activePad?.id ?? null, accountProfile), devices, {
        accountProfile,
        gameProfile: null,
        gameId: null,
        presets,
        prefsProfileId: prefs.profileId,
        pad: activePad,
        samples: activePad ? axisSamplesFor(activePad.identity.fingerprint) : null,
      }),
    [activePad, devices, accountProfile, presets, prefs.profileId],
  );
  const profile = useMemo(() => withBigPictureDefaults(resolution.profile), [resolution]);
  const haptics = room.haptics !== "off" && profile.vibration !== false;
  const strength = room.haptics;

  const scopeOptions = useMemo<InputScopeOptions>(
    () => ({
      profile,
      resolveProfile: (pad: PadLike | null) => {
        if (!pad) return profile;
        const resolved = resolveProfileForPad(pad.id, padFamily(pad.id, accountProfile), devices, {
          accountProfile,
          gameProfile: null,
          gameId: null,
          presets,
          prefsProfileId: prefs.profileId,
        });
        return withBigPictureDefaults(resolved.profile);
      },
      haptics,
      hapticsStrength: strength,
      cueHaptics: true,
    }),
    [profile, accountProfile, devices, presets, prefs.profileId, haptics, strength],
  );

  return {
    connected: Boolean(activePad),
    family: resolution.glyphFamily,
    name: activePad ? identityLabel(activePad.identity) : null,
    profile,
    haptics,
    scopeOptions,
  };
}

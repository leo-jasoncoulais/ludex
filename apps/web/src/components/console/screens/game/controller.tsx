import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Gamepad2, Joystick, RotateCcw, Usb, Vibrate } from "lucide-react";
import { api } from "@/lib/api";
import { profileSummary } from "@/lib/console/controller";
import { t } from "@/lib/i18n";
import { isNative, native } from "@/lib/native";
import { qk } from "@/lib/query-keys";
import type { ControllerProfile, ControllerProfilesResponse } from "@/lib/types";
import { useConsole } from "../../core/context";
import {
  ACCOUNT_PROFILE,
  CUSTOM_PROFILE,
  gameProfileChoice,
  stepTuning,
  tuningAtEdge,
  tuningProgress,
  type TuningField,
  withGameProfile,
} from "../../data/game-controller";
import { ChoiceRow, Row, StepperRow, ToggleRow } from "../../ui/controls";
import { desktopOnlyReason, type GameModel } from "./model";
import { Block, SectionScroller } from "./parts";

const AUTO_DEVICE = "";

/**
 * How a pad behaves in this game: the profile it follows (the account's, or
 * an override stored with the game), and on the desktop the pad the game is
 * allowed to see.
 */
export function ControllerSection({ model }: { model: GameModel }) {
  const { gameId, game, offline } = model;
  const { toast, confirm } = useConsole();
  const queryClient = useQueryClient();
  const desktop = isNative();
  const [saving, setSaving] = useState(false);

  const profiles = useQuery({
    queryKey: qk.controllerProfiles,
    queryFn: () => api.controllerProfiles(),
    enabled: !offline,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const devices = useQuery({
    queryKey: qk.gameControllers(gameId),
    queryFn: () => native.gameControllers(gameId),
    enabled: desktop,
    staleTime: 15_000,
    retry: false,
  });

  const choice = useMemo(() => gameProfileChoice(profiles.data, gameId), [profiles.data, gameId]);
  const override = choice.override;
  const offlineReason = t("This device is offline. Installed games still play.");
  const locked = offline || profiles.isPending || saving;
  const lockedReason = offline ? offlineReason : t("Loading");

  /** Write (or delete) this game's override. */
  const save = async (profile: ControllerProfile | null, announce?: string) => {
    if (saving) return;
    setSaving(true);
    try {
      const entry = profile ? await api.saveControllerProfile(gameId, profile) : null;
      if (!profile) await api.deleteControllerProfile(gameId);
      // The save's own answer is the new truth: show it now, and let the next
      // reader confirm it with the server instead of refetching under the pad.
      queryClient.setQueryData<ControllerProfilesResponse>(qk.controllerProfiles, (current) => withGameProfile(current, gameId, entry));
      void queryClient.invalidateQueries({ queryKey: qk.controllerProfiles, refetchType: "none" });
      if (announce) toast({ title: announce, description: game.title, tone: "success" });
    } catch (cause) {
      model.fail(t("Could not save the controller profile"), cause);
    } finally {
      setSaving(false);
    }
  };

  const pick = (value: string) => {
    if (value === CUSTOM_PROFILE) return;
    const option = choice.options.find((entry) => entry.value === value);
    if (!option) return;
    void save(
      option.profile,
      value === ACCOUNT_PROFILE ? t("This game follows the account profile") : t("{profile} profile set for this game", { profile: option.label }),
    );
  };

  const reset = async () => {
    const ok = await confirm({
      danger: true,
      title: t("Remove this game's profile?"),
      message: t("{title} goes back to the account profile. The tuning made here is lost.", { title: game.title }),
      confirmLabel: t("Remove"),
    });
    if (ok) void save(null, t("This game follows the account profile"));
  };

  const stepper = (field: TuningField, label: string, detail: string) => {
    if (!override) return null;
    const edge = tuningAtEdge(override, field);
    return (
      <StepperRow
        key={field}
        label={label}
        detail={detail}
        value={override[field].toFixed(2)}
        progress={tuningProgress(override, field)}
        canDecrease={!edge.min}
        canIncrease={!edge.max}
        disabled={locked}
        reason={lockedReason}
        onStep={(delta) => void save(stepTuning(override, field, delta))}
      />
    );
  };

  const inventory = devices.data;
  const joysticks = inventory?.inventory.devices.filter((device) => device.isJoystick && device.deviceId) ?? [];
  const pad = inventory?.virtualPad ?? null;
  const nativeReason = desktop ? t("Loading") : desktopOnlyReason();

  const setDevice = async (deviceId: string) => {
    try {
      const next = await native.setGameController(gameId, deviceId || null);
      queryClient.setQueryData(qk.gameControllers(gameId), next);
      toast({
        title: deviceId ? t("Preferred controller saved") : t("Controller order reset"),
        description: deviceId
          ? t("The other joysticks are hidden from this game at its next launch.")
          : t("The game follows the host order again."),
        tone: "success",
      });
    } catch (cause) {
      model.fail(t("Could not save the preferred controller"), cause);
    }
  };

  const setVirtualPad = async (enabled: boolean) => {
    try {
      const next = await native.setGameVirtualPad(gameId, enabled);
      queryClient.setQueryData(qk.gameControllers(gameId), next);
      toast({
        title: enabled ? t("Virtual gamepad enabled") : t("Virtual gamepad disabled"),
        description: enabled
          ? t("The next launch creates one virtual pad and hides the physical ones.")
          : t("The next launch keeps the physical pads and the host order."),
        tone: "success",
      });
    } catch (cause) {
      model.fail(t("Could not save the virtual gamepad option"), cause);
    }
  };

  return (
    <SectionScroller testId="game-controller">
      <Block
        title={t("Controller profile")}
        description={
          override
            ? t("This game has its own profile. It replaces the account profile whenever the game is the one being played.")
            : t("This game follows your account profile. Pick a preset to give it its own.")
        }
      >
        <ChoiceRow
          label={t("Profile for this game")}
          detail={profileSummary(choice.effective)}
          icon={<Gamepad2 aria-hidden="true" />}
          value={choice.value}
          options={choice.options.map((option) => ({ value: option.value, label: option.label, detail: option.detail }))}
          onChange={pick}
          disabled={locked}
          reason={lockedReason}
          data-testid="controller-profile"
        />
        {!override && (
          <Row
            label={t("Tune for this game")}
            detail={t("Starts from the account profile and opens deadzone, sensitivity and trigger settings for this game only.")}
            icon={<Joystick aria-hidden="true" />}
            disabled={locked}
            reason={lockedReason}
            onPress={() => void save({ ...choice.effective }, t("This game has its own profile"))}
            data-testid="controller-tune"
          />
        )}
      </Block>

      {override && (
        <Block title={t("Tuning")} description={t("Left and right change a value. Every change is saved at once.")}>
          {stepper("deadzone", t("Deadzone"), t("How far a stick moves before the game sees it."))}
          {stepper("sensitivity", t("Sensitivity"), t("How much a stick movement counts."))}
          {stepper("curve", t("Curve"), t("Above 1, small movements are finer and large ones faster."))}
          {stepper("triggerThreshold", t("Trigger threshold"), t("How far a trigger is pulled before it counts as pressed."))}
          <ToggleRow
            label={t("Invert X")}
            checked={override.invertX}
            onChange={(next) => void save({ ...override, invertX: next })}
            disabled={locked}
            reason={lockedReason}
          />
          <ToggleRow
            label={t("Invert Y")}
            checked={override.invertY}
            onChange={(next) => void save({ ...override, invertY: next })}
            disabled={locked}
            reason={lockedReason}
          />
          <ToggleRow
            label={t("Vibration")}
            icon={<Vibrate aria-hidden="true" />}
            checked={override.vibration}
            onChange={(next) => void save({ ...override, vibration: next })}
            disabled={locked}
            reason={lockedReason}
          />
          <Row
            tone="danger"
            label={t("Remove this game's profile")}
            detail={t("Back to the account profile.")}
            icon={<RotateCcw aria-hidden="true" />}
            disabled={locked}
            reason={lockedReason}
            onPress={() => void reset()}
          />
        </Block>
      )}

      <Block
        title={t("On this device")}
        description={
          desktop
            ? (inventory?.launch.summary ?? inventory?.inventory.note ?? t("Which controller this game is allowed to see when it starts."))
            : t("Choosing which controller a game sees needs the Ludex desktop app: it sets the game's launch environment.")
        }
      >
        <ChoiceRow
          label={t("Preferred controller")}
          detail={inventory?.launch.warning ?? t("The other joysticks are hidden from this game, so a wheel or a second pad cannot take player one.")}
          icon={<Usb aria-hidden="true" />}
          value={inventory?.preferred?.deviceId ?? AUTO_DEVICE}
          options={[
            { value: AUTO_DEVICE, label: t("Automatic (host order)") },
            ...joysticks.map((device) => ({
              value: device.deviceId ?? "",
              label: device.name,
              detail: device.connected ? undefined : t("Not connected."),
            })),
            ...(inventory?.preferred && !joysticks.some((device) => device.deviceId === inventory.preferred?.deviceId)
              ? [{ value: inventory.preferred.deviceId, label: inventory.preferred.name, detail: t("Not connected.") }]
              : []),
          ]}
          onChange={(deviceId) => void setDevice(deviceId)}
          disabled={!inventory}
          reason={nativeReason}
          data-testid="controller-device"
        />
        <ToggleRow
          label={t("Virtual gamepad")}
          detail={
            pad
              ? (pad.warning ?? pad.detail)
              : t("One virtual pad the game binds to, fed by whichever controller you hold.")
          }
          icon={<Gamepad2 aria-hidden="true" />}
          checked={pad?.enabled ?? false}
          onChange={(next) => void setVirtualPad(next)}
          disabled={!pad || pad.status !== "available"}
          reason={pad ? pad.detail : nativeReason}
        />
      </Block>
    </SectionScroller>
  );
}

import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Play } from "lucide-react";
import { errorMessage } from "@/lib/http";
import { t } from "@/lib/i18n";
import { isNative, native } from "@/lib/native";
import { qk } from "@/lib/query-keys";
import type { AudioVolumeState } from "@/lib/types";
import { uiSound } from "@/lib/ui-sound";
import { clampVolume, stepVolume } from "@/lib/ui-sound-specs";
import { useBigPicturePrefs } from "@/lib/console/use-controller-prefs";
import { useConsoleRoom } from "@/lib/console/use-console-room";
import { useConsole } from "../../core/context";
import { ChoiceRow, Row, Section, StepperRow, ToggleRow } from "../../ui/controls";

/* --------------------------------------------------------------------------
   Audio: the output device and its volume (the sound server's, through the
   desktop app), and the Console's own interface sounds.

   The shell already owns one `useConsoleAudio()` for the volume read-out and
   the "a game fell back to another output" notices. Mounting a second copy
   here would raise every notice twice, so these rows talk to the same native
   commands and share the same `qk.audioSinks` cache instead.
   -------------------------------------------------------------------------- */

interface OutputModel {
  /** `pactl` answered and at least one output exists. */
  supported: boolean;
  reason: string | undefined;
  devices: { name: string; label: string }[];
  /** The global override; empty follows the system default. */
  selected: string;
  volume: number;
  muted: boolean;
  step: (delta: -1 | 1) => void;
  setMuted: (next: boolean) => void;
  setDevice: (name: string) => void;
  test: () => void;
}

function useOutput(): OutputModel {
  const { toast, cue } = useConsole();
  const client = useQueryClient();
  const desktop = isNative();
  const [state, setState] = useState<AudioVolumeState | null>(null);
  /** One volume command at a time: two reads racing would lose a step. */
  const queue = useRef<Promise<void>>(Promise.resolve());

  const overview = useQuery({
    queryKey: qk.audioSinks,
    queryFn: () => native.audioSinks(),
    enabled: desktop,
    staleTime: 15_000,
    retry: false,
  }).data;

  const refresh = useCallback(() => {
    if (!desktop) return;
    void native
      .audioVolumeState()
      .then(setState)
      .catch(() => undefined);
  }, [desktop]);

  // A device switch changes the resolved output; read its volume again.
  useEffect(() => {
    refresh();
  }, [refresh, overview]);

  const fail = useCallback(
    (title: string) => (cause: unknown) => {
      cue("error");
      toast({ title, description: errorMessage(cause), tone: "danger" });
    },
    [cue, toast],
  );

  const send = useCallback(
    (direction: "up" | "down" | "toggleMute") => {
      if (!desktop) return;
      queue.current = queue.current
        .catch(() => undefined)
        .then(() => native.audioVolumeStep(direction))
        .then(setState)
        .catch(fail(t("Could not change the volume")));
    },
    [desktop, fail],
  );

  const supported = Boolean(overview?.pactl && overview.sinks.length > 0);
  const muted = state?.muted ?? false;

  return {
    supported,
    reason: !desktop
      ? t("Available in the desktop app.")
      : supported
        ? undefined
        : t("Audio routing needs PipeWire or PulseAudio (pactl) on this Linux desktop."),
    devices: [
      { name: "", label: t("System default") },
      ...(overview?.sinks ?? []).map((sink) => ({ name: sink.name, label: sink.description })),
    ],
    selected: overview?.globalDefault ?? "",
    volume: state?.percent ?? 0,
    muted,
    step: (delta) => send(delta > 0 ? "up" : "down"),
    setMuted: (next) => {
      if (next !== muted) send("toggleMute");
    },
    setDevice: (name) => {
      void native
        .setAudioDefaultSink(name)
        .then(() => client.invalidateQueries({ queryKey: qk.audioSinks }))
        .then(() => client.invalidateQueries({ queryKey: qk.desktopSettings }))
        .then(refresh)
        .catch(fail(t("Could not save the default output")));
    },
    test: () => {
      const target = state?.sink || overview?.globalDefault || overview?.defaultSink || "";
      if (!target) {
        toast({ title: t("No audio device is available"), description: t("Connect an output and try again."), tone: "danger" });
        return;
      }
      void native
        .audioTestSink(target)
        .then((player) =>
          toast({
            title: t("Test tone playing"),
            description: t("{device} through {player}.", { device: state?.label || target, player }),
          }),
        )
        .catch(fail(t("Could not play the test tone")));
    },
  };
}

export function AudioSection() {
  const output = useOutput();
  const [room, setRoom] = useConsoleRoom();
  const [prefs, updatePrefs] = useBigPicturePrefs();

  const soundsOn = room.sound !== "off";
  const interfaceVolume = clampVolume(prefs.sound.volume);
  const blocked = Boolean(output.reason);

  const setInterfaceVolume = (delta: -1 | 1) => {
    const volume = stepVolume(prefs.sound.volume, delta);
    // Heard at once: the shell applies the stored value a render later.
    uiSound.setPrefs({ enabled: soundsOn, volume });
    updatePrefs({ sound: { ...prefs.sound, volume } });
    uiSound.play("move");
  };

  return (
    <>
      <Section title={t("Output")}>
        <ChoiceRow
          label={t("Output device")}
          detail={t("Games without their own device, and the Console, play here.")}
          value={output.selected}
          options={output.devices.map((device) => ({ value: device.name, label: device.label }))}
          disabled={blocked}
          reason={output.reason}
          onChange={output.setDevice}
          data-testid="settings-audio-device"
        />
        <StepperRow
          label={t("Volume")}
          detail={t("The volume of the output device, in steps of 5%.")}
          value={output.supported ? (output.muted ? t("Muted") : `${output.volume}%`) : "—"}
          progress={output.supported ? (output.muted ? 0 : output.volume / 100) : undefined}
          canDecrease={output.volume > 0}
          canIncrease={output.volume < 100}
          disabled={blocked}
          reason={output.reason}
          onStep={output.step}
          data-testid="settings-audio-volume"
        />
        <ToggleRow
          label={t("Mute")}
          detail={t("Silences the output until you turn this off.")}
          checked={output.muted}
          disabled={blocked}
          reason={output.reason}
          onChange={output.setMuted}
        />
        <Row
          icon={<Play aria-hidden="true" />}
          data-verb="play"
          label={t("Test sound")}
          detail={t("Plays a short tone on the output device.")}
          disabled={blocked}
          reason={output.reason}
          onPress={output.test}
        />
      </Section>

      <Section title={t("Interface sounds")}>
        <ToggleRow
          label={t("Interface sounds")}
          detail={t("Short cues for moving, confirming and launching. Always silent while a game runs.")}
          checked={soundsOn}
          onChange={(next) => {
            uiSound.setPrefs({ enabled: next, volume: interfaceVolume });
            updatePrefs({ sound: { ...prefs.sound, enabled: next } });
            setRoom({ ...room, sound: next ? "full" : "off" });
          }}
          data-testid="settings-ui-sounds"
        />
        <ToggleRow
          label={t("Fewer sounds")}
          detail={t("Keeps the essential cues and drops the sound of every move.")}
          checked={room.sound === "reduced"}
          disabled={!soundsOn}
          reason={t("Interface sounds are off.")}
          onChange={(next) => setRoom({ ...room, sound: next ? "reduced" : "full" })}
        />
        <StepperRow
          label={t("Interface volume")}
          detail={t("How loud the cues are on this device.")}
          value={`${Math.round(interfaceVolume * 100)}%`}
          progress={interfaceVolume}
          canDecrease={interfaceVolume > 0}
          canIncrease={interfaceVolume < 1}
          disabled={!soundsOn}
          reason={t("Interface sounds are off.")}
          onStep={setInterfaceVolume}
          data-testid="settings-ui-volume"
        />
        <Row
          icon={<Play aria-hidden="true" />}
          data-verb="play"
          label={t("Test interface sound")}
          detail={t("Plays a cue at the interface volume.")}
          disabled={!soundsOn}
          reason={t("Interface sounds are off.")}
          onPress={() => uiSound.play("launch")}
        />
      </Section>
    </>
  );
}

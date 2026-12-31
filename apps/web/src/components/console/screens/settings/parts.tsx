import type { ReactNode } from "react";
import { errorMessage } from "@/lib/http";
import { t } from "@/lib/i18n";
import { nearestPresetIndex, presetEnds, progressBetween, stepPreset } from "../../data/settings-model";
import type { ConsoleApi } from "../../core/context";
import { Row, StepperRow } from "../../ui/controls";

/* --------------------------------------------------------------------------
   Pieces every Settings section shares.

   A section is a list of kit rows; these are the three shapes the kit does not
   name: a fact that cannot be changed, a stepper that walks a list of presets,
   and the verb a row publishes for the legend (`data-verb`, read by the
   screen when the row takes the ring).
   -------------------------------------------------------------------------- */

/** What A does on a row, for the legend. The screen maps it to a label. */
export type RowVerb = "open" | "change" | "run" | "play" | "edit" | "add";

interface CommonRowProps {
  label: string;
  detail?: string;
  icon?: ReactNode;
  disabled?: boolean;
  reason?: string;
  "data-testid"?: string;
}

/** A fact: focusable so the list scrolls to it, but A has nothing to do. */
export function InfoRow({ label, value, detail, icon, ...rest }: CommonRowProps & { value?: ReactNode }) {
  return <Row kind="info" label={label} value={value} detail={detail} icon={icon} {...rest} />;
}

/** A number picked from a list of presets with left/right. */
export function PresetRow({
  values,
  value,
  format,
  onChange,
  meter = true,
  ...rest
}: CommonRowProps & {
  values: readonly number[];
  value: number;
  format: (value: number) => string;
  onChange: (next: number) => void;
  /** Draw the position in the list under the value. */
  meter?: boolean;
}) {
  const ends = presetEnds(values, value);
  return (
    <StepperRow
      {...rest}
      value={format(value)}
      canDecrease={ends.canDecrease}
      canIncrease={ends.canIncrease}
      progress={meter ? progressBetween(nearestPresetIndex(values, value), 0, values.length - 1) : undefined}
      onStep={(delta) => {
        const next = stepPreset(values, value, delta);
        if (next !== value) onChange(next);
      }}
    />
  );
}

/** Run a native or network action; a failure is told, never thrown at the player. */
export function attempt(
  api: Pick<ConsoleApi, "toast" | "cue">,
  failure: string,
  action: () => Promise<unknown>,
): Promise<boolean> {
  return action().then(
    () => true,
    (cause: unknown) => {
      api.cue("error");
      api.toast({ title: failure, description: errorMessage(cause), tone: "danger" });
      return false;
    },
  );
}

/** "On" / "Off", for facts that mirror a switch. */
export function onOff(value: boolean): string {
  return value ? t("On") : t("Off");
}

/**
 * A language change rebuilds the whole Console. The row that caused it marks
 * the moment, and the screen puts the ring back in the rows when it returns
 * within a few seconds, instead of on the section list.
 */
const RESUME_WINDOW_MS = 8000;
let resumeAt = 0;

export function resumeRowsAfterRemount(): void {
  resumeAt = Date.now();
}

export function takeResumeRows(): boolean {
  const due = resumeAt > 0 && Date.now() - resumeAt < RESUME_WINDOW_MS;
  resumeAt = 0;
  return due;
}

import { describe, expect, it } from "vitest";
import {
  DEFAULT_DISPLAY,
  UNDERSCAN_VALUE,
  UI_SCALE_VALUE,
  cycleValue,
  displayStyle,
  sanitizeDisplay,
  stepValue,
  underscanLabel,
  uiScaleLabel,
  type UiScale,
} from "./display";

describe("console display settings", () => {
  it("ships the 100 % scale and the 5 % band", () => {
    expect(DEFAULT_DISPLAY).toEqual({ uiScale: "standard", underscan: "standard" });
    expect(UI_SCALE_VALUE.standard).toBe(1);
    expect(UNDERSCAN_VALUE.standard).toBe(5);
    expect(uiScaleLabel("standard")).toBe("100%");
    expect(underscanLabel("wide")).toBe("7%");
  });

  it("cycles and wraps the two choices", () => {
    const order: readonly UiScale[] = ["compact", "standard", "large"];
    expect(cycleValue(order, "compact", 1)).toBe("standard");
    expect(cycleValue(order, "large", 1)).toBe("compact");
    expect(cycleValue(order, "compact", -1)).toBe("large");
  });

  it("steps without wrapping for a stepper row", () => {
    const order: readonly UiScale[] = ["compact", "standard", "large"];
    expect(stepValue(order, "large", 1)).toBe("large");
    expect(stepValue(order, "compact", -1)).toBe("compact");
    expect(stepValue(order, "standard", 1)).toBe("large");
  });

  it("ignores a hand-edited record field by field", () => {
    expect(sanitizeDisplay({ uiScale: "huge", underscan: "max" })).toEqual({ uiScale: "standard", underscan: "max" });
    expect(sanitizeDisplay(null)).toEqual(DEFAULT_DISPLAY);
  });

  it("hands the shell its two CSS variables", () => {
    expect(displayStyle({ uiScale: "large", underscan: "wide" })).toEqual({ "--cx-scale": "1.1", "--cx-safe": "7" });
  });
});

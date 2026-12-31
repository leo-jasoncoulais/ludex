import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from "lucide-react";
import { t } from "@/lib/i18n";
import { useGlyphFamily } from "../../core/pad-family";
import { padKeyLabel, type PadKey } from "../../core/pad";
import { Overlay } from "../../ui/scope";

/* --------------------------------------------------------------------------
   Button test.

   What the Console receives from the pad, drawn as the pad: every button
   lights while it is held and each stick moves its dot. It reads the Gamepad
   API directly (the raw buttons, before any profile remaps them), so a wrong
   mapping is visible here. B (or Esc) closes it; everything else only lights.
   -------------------------------------------------------------------------- */

interface PadSnapshot {
  id: string;
  /** Pressed flags of the standard layout, index = Gamepad button index. */
  buttons: boolean[];
  /** Left X/Y, right X/Y, each -1..1. */
  axes: [number, number, number, number];
}

function readPad(): PadSnapshot | null {
  if (typeof navigator === "undefined" || typeof navigator.getGamepads !== "function") return null;
  let pads: (Gamepad | null)[];
  try {
    pads = Array.from(navigator.getGamepads() ?? []);
  } catch {
    return null;
  }
  // The pad being pressed right now wins; otherwise the first connected one.
  const live = pads.filter((pad): pad is Gamepad => Boolean(pad && pad.connected));
  const pad = live.find((item) => item.buttons.some((button) => button.pressed)) ?? live[0];
  if (!pad) return null;
  const axis = (index: number) => Math.round((pad.axes[index] ?? 0) * 20) / 20;
  return {
    id: pad.id,
    buttons: pad.buttons.map((button) => button.pressed || button.value > 0.5),
    axes: [axis(0), axis(1), axis(2), axis(3)],
  };
}

function sameSnapshot(a: PadSnapshot | null, b: PadSnapshot | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.id === b.id &&
    a.buttons.length === b.buttons.length &&
    a.buttons.every((pressed, index) => pressed === b.buttons[index]) &&
    a.axes.every((value, index) => value === b.axes[index])
  );
}

function usePadSnapshot(): PadSnapshot | null {
  const [snapshot, setSnapshot] = useState<PadSnapshot | null>(readPad);
  useEffect(() => {
    let frame = 0;
    const tick = () => {
      const next = readPad();
      setSnapshot((current) => (sameSnapshot(current, next) ? current : next));
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, []);
  return snapshot;
}

const FACE: readonly { key: PadKey; index: number; place: string }[] = [
  { key: "y", index: 3, place: "top" },
  { key: "x", index: 2, place: "left" },
  { key: "b", index: 1, place: "right" },
  { key: "a", index: 0, place: "bottom" },
];

export function PadTest({ onClose }: { onClose: () => void }) {
  const pad = usePadSnapshot();
  const glyphs = useGlyphFamily();
  const family = glyphs === "keyboard" ? "xbox" : glyphs;
  const root = typeof document === "undefined" ? null : document.querySelector("[data-cx-root]");
  if (!root) return null;

  const on = (index: number) => (pad?.buttons[index] ? "true" : undefined);
  const key = (name: PadKey, index: number) => (
    <span className="cx-padtest-key" data-on={on(index)} data-key={name}>
      {padKeyLabel(name, family)}
    </span>
  );
  const stick = (label: string, x: number, y: number, press: number) => (
    <span className="cx-padtest-stick" data-on={on(press)} aria-label={label}>
      <span className="cx-padtest-dot" style={{ transform: `translate3d(${x * 100}%, ${y * 100}%, 0)` }} />
    </span>
  );

  return createPortal(
    <Overlay
      id="pad-test"
      title={t("Button test")}
      onClose={onClose}
      backLabel={t("Close")}
      confirmLabel={null}
      onMove={() => true}
      panelClassName="cx-padtest"
      data-testid="pad-test"
    >
      <p className="cx-dialog-message">
        {pad
          ? t("Press every button and move the sticks. Each one lights while the Console receives it.")
          : t("No controller detected. Connect one and press a button.")}
      </p>
      <div className="cx-padtest-pad" aria-hidden="true" data-idle={pad ? undefined : "true"}>
        <div className="cx-padtest-row" data-row="shoulders">
          <span className="cx-padtest-pair">
            {key("lt", 6)}
            {key("lb", 4)}
          </span>
          <span className="cx-padtest-pair">
            {key("rb", 5)}
            {key("rt", 7)}
          </span>
        </div>
        <div className="cx-padtest-row" data-row="main">
          <span className="cx-padtest-cross">
            <span className="cx-padtest-key" data-place="top" data-on={on(12)}>
              <ArrowUp />
            </span>
            <span className="cx-padtest-key" data-place="left" data-on={on(14)}>
              <ArrowLeft />
            </span>
            <span className="cx-padtest-key" data-place="right" data-on={on(15)}>
              <ArrowRight />
            </span>
            <span className="cx-padtest-key" data-place="bottom" data-on={on(13)}>
              <ArrowDown />
            </span>
          </span>
          <span className="cx-padtest-middle">
            <span className="cx-padtest-key" data-shape="pill" data-on={on(8)}>
              {t("View")}
            </span>
            <span className="cx-padtest-key" data-shape="pill" data-on={on(16) ?? on(17)}>
              {t("Guide")}
            </span>
            <span className="cx-padtest-key" data-shape="pill" data-on={on(9)}>
              {padKeyLabel("start", family)}
            </span>
          </span>
          <span className="cx-padtest-cross">
            {FACE.map((face) => (
              <span key={face.key} className="cx-padtest-key" data-place={face.place} data-on={on(face.index)}>
                {padKeyLabel(face.key, family)}
              </span>
            ))}
          </span>
        </div>
        <div className="cx-padtest-row" data-row="sticks">
          {stick(t("Left stick"), pad?.axes[0] ?? 0, pad?.axes[1] ?? 0, 10)}
          {stick(t("Right stick"), pad?.axes[2] ?? 0, pad?.axes[3] ?? 0, 11)}
        </div>
      </div>
      {pad && <p className="cx-padtest-name">{pad.id}</p>}
    </Overlay>,
    root,
  );
}

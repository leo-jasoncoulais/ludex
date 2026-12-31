import { cn } from "@/lib/cn";
import { useGlyphFamily } from "../core/pad-family";
import { useLegendHints, type Hint } from "../core/legend";
import { padKeyLabel, padKeyShape, type PadKey } from "../core/pad";

/** One button of the pad in the player's hands, drawn as a badge. */
export function PadGlyph({ button, className }: { button: PadKey | "dpad"; className?: string }) {
  const family = useGlyphFamily();
  if (button === "dpad") {
    return (
      <span className={cn("cx-glyph", className)} data-shape="dpad" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="1em" height="1em" fill="currentColor">
          <path d="M9 2h6v7h7v6h-7v7H9v-7H2V9h7z" />
        </svg>
      </span>
    );
  }
  return (
    <span className={cn("cx-glyph", className)} data-shape={padKeyShape(button, family)} data-key={button} aria-hidden="true">
      {padKeyLabel(button, family)}
    </span>
  );
}

export function HintItem({ hint }: { hint: Hint }) {
  return (
    <span className="cx-hint">
      <span className="cx-hint-keys">
        {hint.keys === "dpad" ? (
          <PadGlyph button="dpad" />
        ) : (
          hint.keys.map((key) => <PadGlyph key={key} button={key} />)
        )}
      </span>
      <span className="cx-hint-label">{hint.label}</span>
    </span>
  );
}

/** The button legend: always the hints of the surface that owns the pad. */
export function Legend() {
  const hints = useLegendHints();
  return (
    <footer className="cx-legend" data-cx-legend="true" aria-hidden="true">
      {hints.map((hint, index) => (
        <HintItem key={`${index}:${hint.label}`} hint={hint} />
      ))}
    </footer>
  );
}

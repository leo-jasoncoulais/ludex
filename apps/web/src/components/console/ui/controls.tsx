import type { ReactNode } from "react";
import { Check, ChevronRight, Minus, Plus } from "lucide-react";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { dialogs } from "../core/dialogs";
import type { ChoiceOption } from "../core/context";
import type { MoveHandler } from "../core/focus";
import { Focusable } from "./scope";

/* --------------------------------------------------------------------------
   The Console control kit. Every control is a Focusable, sized in console
   units, and reads at three metres. Screens compose these; they do not style
   their own buttons.
   -------------------------------------------------------------------------- */

interface PressProps {
  onPress?: () => void;
  disabled?: boolean;
  /** Told to the player when a disabled control is pressed. */
  reason?: string;
  autoFocus?: boolean;
  onFocused?: () => void;
}

export interface ButtonProps extends PressProps {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "md" | "lg";
  icon?: ReactNode;
  /** Small text under the label (a size, a version). */
  detail?: string;
  className?: string;
  children: ReactNode;
  "data-testid"?: string;
}

export function Button({ variant = "secondary", size = "md", icon, detail, className, children, ...rest }: ButtonProps) {
  return (
    <Focusable className={cn("cx-button", className)} data-variant={variant} data-size={size} {...rest}>
      {icon && <span className="cx-button-icon">{icon}</span>}
      <span className="cx-button-text">
        <span className="cx-button-label">{children}</span>
        {detail && <span className="cx-button-detail">{detail}</span>}
      </span>
    </Focusable>
  );
}

/** A round, icon-only action. `label` is its accessible name and tooltip caption. */
export function IconButton({
  label,
  icon,
  active,
  className,
  ...rest
}: PressProps & { label: string; icon: ReactNode; active?: boolean; className?: string }) {
  return (
    <Focusable className={cn("cx-icon-button", className)} aria-label={label} data-active={active ? "true" : undefined} {...rest}>
      {icon}
      <span className="cx-icon-button-caption">{label}</span>
    </Focusable>
  );
}

export interface RowProps extends PressProps {
  label: string;
  /** One sentence under the label. */
  detail?: string;
  /** Current value, drawn at the trailing edge. */
  value?: ReactNode;
  icon?: ReactNode;
  /** `nav` draws a chevron: the row opens something. */
  kind?: "nav" | "action" | "info";
  tone?: "default" | "danger";
  className?: string;
  trailing?: ReactNode;
  role?: string;
  "aria-checked"?: boolean;
  "aria-valuetext"?: string;
  onMove?: MoveHandler;
  "data-testid"?: string;
}

/** A list row: label, optional detail, value at the trailing edge. */
export function Row({ label, detail, value, icon, kind = "action", tone = "default", className, trailing, ...rest }: RowProps) {
  return (
    <Focusable className={cn("cx-row", className)} data-tone={tone} data-kind={kind} {...rest}>
      {icon && <span className="cx-row-icon">{icon}</span>}
      <span className="cx-row-text">
        <span className="cx-row-label">{label}</span>
        {detail && <span className="cx-row-detail">{detail}</span>}
      </span>
      {value !== undefined && value !== null && <span className="cx-row-value">{value}</span>}
      {trailing}
      {kind === "nav" && <ChevronRight className="cx-row-chevron" aria-hidden="true" />}
    </Focusable>
  );
}

/** On/off. A flips it. */
export function ToggleRow({
  checked,
  onChange,
  ...rest
}: Omit<RowProps, "onPress" | "value" | "kind" | "trailing"> & { checked: boolean; onChange: (next: boolean) => void }) {
  return (
    <Row
      {...rest}
      role="switch"
      aria-checked={checked}
      onPress={() => onChange(!checked)}
      trailing={
        <span className="cx-switch" data-on={checked ? "true" : "false"} aria-hidden="true">
          <span className="cx-switch-thumb" />
        </span>
      }
      value={checked ? t("On") : t("Off")}
    />
  );
}

/** One value out of a list. A opens the picker. */
export function ChoiceRow<T>({
  value,
  options,
  onChange,
  title,
  ...rest
}: Omit<RowProps, "onPress" | "value" | "kind" | "trailing"> & {
  value: T;
  options: readonly ChoiceOption<T>[];
  onChange: (next: T) => void;
  /** Picker title; defaults to the row label. */
  title?: string;
}) {
  const current = options.find((option) => Object.is(option.value, value));
  return (
    <Row
      {...rest}
      kind="nav"
      value={current?.label ?? "—"}
      onPress={() => {
        void dialogs.choose<T>({ title: title ?? rest.label, message: rest.detail, options, value }).then((next) => {
          if (next !== null && !Object.is(next, value)) onChange(next);
        });
      }}
    />
  );
}

/** A value changed with left/right (volume, scale). A steps forward. */
export function StepperRow({
  value,
  onStep,
  progress,
  canDecrease = true,
  canIncrease = true,
  ...rest
}: Omit<RowProps, "onPress" | "value" | "kind" | "trailing"> & {
  /** What the row shows: "70%", "Large". */
  value: string;
  onStep: (delta: -1 | 1) => void;
  /** 0–1 fills a meter under the value. */
  progress?: number;
  canDecrease?: boolean;
  canIncrease?: boolean;
}) {
  const locked = rest.disabled === true;
  return (
    <Row
      {...rest}
      role="slider"
      aria-valuetext={value}
      onPress={() => {
        if (canIncrease) onStep(1);
      }}
      onMove={(direction) => {
        if (locked) return false;
        if (direction === "left") {
          if (canDecrease) onStep(-1);
          return true;
        }
        if (direction === "right") {
          if (canIncrease) onStep(1);
          return true;
        }
        return false;
      }}
      trailing={
        <span className="cx-stepper" aria-hidden="true">
          <Minus className="cx-stepper-arrow" data-dim={canDecrease ? undefined : "true"} />
          <span className="cx-stepper-value">
            {value}
            {progress !== undefined && (
              <span className="cx-meter" data-size="sm">
                <span className="cx-meter-fill" style={{ transform: `scaleX(${Math.min(1, Math.max(0, progress))})` }} />
              </span>
            )}
          </span>
          <Plus className="cx-stepper-arrow" data-dim={canIncrease ? undefined : "true"} />
        </span>
      }
    />
  );
}

/** A titled group of rows. `data-cx-snap` keeps the title on screen with its rows. */
export function Section({ title, description, children, className }: { title?: string; description?: string; children: ReactNode; className?: string }) {
  return (
    <section className={cn("cx-section", className)}>
      {title && <h3 className="cx-section-title">{title}</h3>}
      {description && <p className="cx-section-description">{description}</p>}
      <div className="cx-section-body">{children}</div>
    </section>
  );
}

/** A progress meter. Only `transform` changes, so a busy download costs nothing. */
export function Meter({ value, tone = "signal", size = "md", className }: { value: number | null; tone?: "signal" | "ok" | "danger" | "muted"; size?: "sm" | "md"; className?: string }) {
  const known = value !== null && Number.isFinite(value);
  return (
    <span className={cn("cx-meter", className)} data-tone={tone} data-size={size} data-indeterminate={known ? undefined : "true"} role="progressbar" aria-valuenow={known ? Math.round((value ?? 0) * 100) : undefined} aria-valuemin={0} aria-valuemax={100}>
      <span className="cx-meter-fill" style={known ? { transform: `scaleX(${Math.min(1, Math.max(0, value ?? 0))})` } : undefined} />
    </span>
  );
}

export function Tag({ children, tone = "default", icon }: { children: ReactNode; tone?: "default" | "signal" | "ok" | "danger" | "warn"; icon?: ReactNode }) {
  return (
    <span className="cx-tag" data-tone={tone}>
      {icon}
      {children}
    </span>
  );
}

/** Facts on one line, separated by a dot: "2023 · Action · 42 GB". */
export function MetaLine({ items, className }: { items: readonly (string | null | undefined | false)[]; className?: string }) {
  const shown = items.filter((item): item is string => Boolean(item));
  if (shown.length === 0) return null;
  return (
    <p className={cn("cx-meta", className)}>
      {shown.map((item, index) => (
        <span key={`${index}:${item}`}>{item}</span>
      ))}
    </p>
  );
}

export function EmptyState({ icon, title, message, children }: { icon?: ReactNode; title: string; message?: string; children?: ReactNode }) {
  return (
    <div className="cx-empty">
      {icon && <span className="cx-empty-icon">{icon}</span>}
      <h2 className="cx-empty-title">{title}</h2>
      {message && <p className="cx-empty-message">{message}</p>}
      {children && <div className="cx-empty-actions">{children}</div>}
    </div>
  );
}

export function Spinner({ label }: { label?: string }) {
  return (
    <span className="cx-spinner" role="status" aria-label={label ?? t("Loading")}>
      <span className="cx-spinner-ring" />
      {label && <span>{label}</span>}
    </span>
  );
}

/** The tick drawn next to the selected option of a picker. */
export function SelectedMark() {
  return <Check className="cx-selected-mark" aria-hidden="true" />;
}

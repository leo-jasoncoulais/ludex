import { useRef, useState } from "react";
import { ArrowBigUp, Delete, Eye, EyeOff, Space } from "lucide-react";
import { t } from "@/lib/i18n";
import { dialogStore, type DialogEntry } from "../core/dialogs";
import { applyOskEdit, maskValue, oskRows, pageAfterChar, type OskEdit, type OskPage } from "../core/osk";
import { useGlyphFamily } from "../core/pad-family";
import { useStore } from "../core/store";
import { Button, SelectedMark } from "./controls";
import { Focusable, Overlay, Scroller } from "./scope";

/** Renders every open dialog. Mounted by the shell and by each gate. */
export function DialogHost() {
  const entries = useStore(dialogStore);
  return (
    <>
      {entries.map((entry) => (
        <DialogView key={entry.id} entry={entry} />
      ))}
    </>
  );
}

function DialogView({ entry }: { entry: DialogEntry }) {
  if (entry.kind === "confirm") return <ConfirmDialog entry={entry} />;
  if (entry.kind === "choose") return <ChooseDialog entry={entry} />;
  return <KeyboardDialog entry={entry} />;
}

function ConfirmDialog({ entry }: { entry: Extract<DialogEntry, { kind: "confirm" }> }) {
  const { options, resolve } = entry;
  return (
    <Overlay id={`confirm-${entry.id}`} title={options.title} onClose={() => resolve(false)} backLabel={t("Cancel")}>
      {options.message && <p className="cx-dialog-message">{options.message}</p>}
      <div className="cx-dialog-actions">
        {/* Cancel takes the ring: a reflex A must never delete or quit. */}
        <Button autoFocus onPress={() => resolve(false)} data-testid="confirm-cancel">
          {options.cancelLabel ?? t("Cancel")}
        </Button>
        <Button variant={options.danger ? "danger" : "primary"} onPress={() => resolve(true)} data-testid="confirm-accept">
          {options.confirmLabel}
        </Button>
      </div>
    </Overlay>
  );
}

function ChooseDialog({ entry }: { entry: Extract<DialogEntry, { kind: "choose" }> }) {
  const { options, resolve } = entry;
  const hasValue = options.options.some((option) => Object.is(option.value, options.value));
  return (
    <Overlay id={`choose-${entry.id}`} variant="sheet" title={options.title} onClose={() => resolve(null)}>
      {options.message && <p className="cx-dialog-message">{options.message}</p>}
      <Scroller axis="y" className="cx-choice-list" contain>
        {options.options.map((option, index) => {
          const selected = Object.is(option.value, options.value);
          return (
            <Focusable
              key={index}
              className="cx-row"
              data-kind="action"
              role="option"
              aria-selected={selected}
              autoFocus={selected || (!hasValue && index === 0)}
              disabled={option.disabled}
              reason={option.reason}
              onPress={() => resolve(option.value)}
            >
              <span className="cx-row-text">
                <span className="cx-row-label">{option.label}</span>
                {option.detail && <span className="cx-row-detail">{option.detail}</span>}
              </span>
              {selected && <SelectedMark />}
            </Focusable>
          );
        })}
      </Scroller>
    </Overlay>
  );
}

function KeyboardDialog({ entry }: { entry: Extract<DialogEntry, { kind: "keyboard" }> }) {
  const { options, resolve } = entry;
  const kind = options.kind ?? "text";
  const [value, setValue] = useState(options.value ?? "");
  const [page, setPage] = useState<OskPage>(kind === "number" ? "lower" : "lower");
  const [shiftLock, setShiftLock] = useState(false);
  const [revealed, setRevealed] = useState(false);
  // A physical keyboard types straight into the field; Enter then submits
  // instead of pressing whatever key the ring happens to sit on.
  const typedPhysically = useRef(false);
  const onPad = useGlyphFamily() !== "keyboard";

  const edit = (change: OskEdit) =>
    setValue((current) => applyOskEdit(current, change, { maxLength: options.maxLength, kind }));
  const submit = () => resolve(value);

  const pressChar = (char: string) => {
    typedPhysically.current = false;
    edit({ kind: "char", char });
    setPage((current) => pageAfterChar(current, shiftLock));
  };
  const toggleShift = () => {
    if (page === "symbols") {
      setPage("upper");
      return;
    }
    if (page === "upper" && !shiftLock) {
      setShiftLock(true);
      return;
    }
    setShiftLock(false);
    setPage(page === "upper" ? "lower" : "upper");
  };

  const rows = oskRows(page);
  const shown = kind === "password" ? maskValue(value, revealed) : value;

  return (
    <Overlay
      id={`keyboard-${entry.id}`}
      variant="dialog"
      panelClassName="cx-osk"
      aria-label={options.title}
      onClose={() => resolve(null)}
      backLabel={t("Cancel")}
      confirmLabel={t("Type")}
      shortcuts={{
        // With a real keyboard the letters type themselves, so only the pad
        // gets (and is told about) the face-button shortcuts.
        x: { label: onPad ? t("Delete") : undefined, run: () => edit({ kind: "backspace" }), repeat: true },
        y: { label: onPad ? t("Space") : undefined, run: () => edit({ kind: "space" }) },
        lb: { label: onPad ? t("Shift") : undefined, run: toggleShift },
        rb: {
          label: onPad ? t("Symbols") : undefined,
          run: () => setPage((current) => (current === "symbols" ? "lower" : "symbols")),
        },
        start: { label: options.submitLabel ?? t("Done"), run: submit },
      }}
      onType={(key) => {
        if (key === "Enter") {
          if (!typedPhysically.current) return false;
          submit();
          return true;
        }
        typedPhysically.current = true;
        if (key === "Backspace") edit({ kind: "backspace" });
        else if (key === " ") edit({ kind: "space" });
        else edit({ kind: "char", char: key });
        return true;
      }}
      onMove={() => {
        typedPhysically.current = false;
        return false;
      }}
    >
      <p className="cx-osk-title">{options.title}</p>
      <div className="cx-osk-field" data-empty={value ? undefined : "true"} data-testid="osk-field" aria-live="polite">
        <span className="cx-osk-value">{value ? shown : (options.placeholder ?? "")}</span>
        <span className="cx-osk-caret" aria-hidden="true" />
        {kind === "password" && (
          <Focusable className="cx-osk-reveal" aria-label={revealed ? t("Hide") : t("Show")} onPress={() => setRevealed((current) => !current)}>
            {revealed ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
          </Focusable>
        )}
      </div>
      <div className="cx-osk-keys" data-cx-contain="x">
        {rows.map((row, rowIndex) => (
          <div className="cx-osk-row" key={rowIndex}>
            {row.map((char, column) => (
              <Focusable
                key={`${page}:${char}:${column}`}
                className="cx-key"
                data-osk-key={char}
                autoFocus={rowIndex === (kind === "number" ? 0 : 1) && column === 4}
                onPress={() => pressChar(char)}
              >
                {char}
              </Focusable>
            ))}
          </div>
        ))}
        <div className="cx-osk-row" data-kind="actions">
          <Focusable className="cx-key" data-wide="2" data-on={page === "upper" ? "true" : undefined} data-lock={shiftLock ? "true" : undefined} aria-label={t("Shift")} onPress={toggleShift}>
            <ArrowBigUp aria-hidden="true" />
          </Focusable>
          <Focusable className="cx-key" data-wide="2" data-on={page === "symbols" ? "true" : undefined} onPress={() => setPage((current) => (current === "symbols" ? "lower" : "symbols"))}>
            {page === "symbols" ? "abc" : "#+="}
          </Focusable>
          <Focusable className="cx-key" data-wide="3" aria-label={t("Space")} onPress={() => edit({ kind: "space" })}>
            <Space aria-hidden="true" />
          </Focusable>
          <Focusable className="cx-key" data-wide="1" aria-label={t("Delete")} onPress={() => edit({ kind: "backspace" })}>
            <Delete aria-hidden="true" />
          </Focusable>
          <Focusable className="cx-key" data-wide="2" data-variant="primary" data-testid="osk-done" onPress={submit}>
            {options.submitLabel ?? t("Done")}
          </Focusable>
        </div>
      </div>
    </Overlay>
  );
}

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { t } from "@/lib/i18n";
import { setTrackPosition, trackPosition } from "../../core/focus";
import { Overlay, Scroller } from "../../ui/scope";
import { GameLayer } from "./layer";

/**
 * Long text at reading size: a description, a launch log. Nothing in it is
 * focusable, so the D-pad pages the text itself; B closes.
 */
export function ReaderOverlay({
  id,
  title,
  children,
  onClose,
  startAtEnd = false,
}: {
  id: string;
  title: string;
  children: ReactNode;
  onClose: () => void;
  /** Open on the last page (a log is read from its end). */
  startAtEnd?: boolean;
}) {
  const holder = useRef<HTMLDivElement>(null);

  const track = () => holder.current?.querySelector<HTMLElement>("[data-cx-track]") ?? null;
  const page = (delta: -1 | 1) => {
    const element = track();
    const viewport = element?.parentElement;
    if (!element || !viewport) return;
    setTrackPosition(element, trackPosition(element) + delta * viewport.clientHeight * 0.7);
  };

  // Once, when the text is first laid out: later renders keep the reader's page.
  useLayoutEffect(() => {
    if (!startAtEnd) return;
    const element = track();
    if (element) setTrackPosition(element, element.scrollHeight, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <GameLayer>
      <Overlay
        id={id}
        onClose={onClose}
        title={title}
        panelClassName="cx-game-reader"
        confirmLabel={null}
        backLabel={t("Close")}
        hints={[{ keys: "dpad", label: t("Scroll") }]}
        onMove={(direction) => {
          if (direction === "up") page(-1);
          else if (direction === "down") page(1);
          return true;
        }}
        data-testid={id}
      >
        <div ref={holder} className="cx-game-reader-body">
          <Scroller axis="y" trackClassName="cx-game-reader-track">
            {children}
          </Scroller>
        </div>
      </Overlay>
    </GameLayer>
  );
}

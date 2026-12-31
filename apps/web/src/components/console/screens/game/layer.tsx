import { createContext, useContext, type FocusEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";

/* --------------------------------------------------------------------------
   Where the game page's own overlays live.

   The page slides on a transform, and a transformed box would become the
   containing block of anything absolute inside it. Sheets and viewers are
   therefore portalled to a host that sits beside the sliding stage.

   Focus events still bubble through a portal in React. The screen's scope
   remembers the last element that took the ring so B returns to it; an
   overlay's buttons must not overwrite that memory, so the layer swallows
   them once the overlay's own scope has seen them.
   -------------------------------------------------------------------------- */

const LayerHostContext = createContext<HTMLElement | null>(null);

export const GameLayerHost = LayerHostContext.Provider;

function contain(event: FocusEvent) {
  event.stopPropagation();
}

/** Renders `children` (an `Overlay`) above the game page. */
export function GameLayer({ children }: { children: ReactNode }) {
  const host = useContext(LayerHostContext);
  if (!host) return null;
  return createPortal(
    <div className="cx-game-layer" onFocus={contain}>
      {children}
    </div>,
    host,
  );
}

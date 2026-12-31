import { useCallback, useLayoutEffect, useRef } from "react";
import { focusElement } from "../../core/focus";

/**
 * A sheet rendered inside a screen hands the ring back to what opened it.
 *
 * Call the returned function right before opening. When `open` goes back to
 * false the opener takes the ring again if it is still on the page; when it is
 * gone (a new filter removed that tile) the screen's own default applies.
 */
export function useOpener(open: boolean): () => void {
  const opener = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    if (open) {
      wasOpen.current = true;
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    const target = opener.current;
    opener.current = null;
    if (target?.isConnected) focusElement(target, { instant: true });
  }, [open]);
  return useCallback(() => {
    opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  }, []);
}

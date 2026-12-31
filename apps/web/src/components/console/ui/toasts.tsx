import { CircleAlert, CircleCheck, Info } from "lucide-react";
import { useToast } from "@/state/toasts";

/**
 * Console notices. They read the app's one toast store, so every shared hook
 * (bookmark, update, audio fallback) reports here in console type instead of
 * painting a desktop toast over the TV.
 */
export function ConsoleToasts() {
  const { toasts } = useToast();
  if (toasts.length === 0) return null;
  return (
    <div className="cx-toasts" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className="cx-toast" data-tone={toast.tone} data-testid="console-toast">
          <span className="cx-toast-icon" aria-hidden="true">
            {toast.tone === "danger" ? <CircleAlert /> : toast.tone === "success" ? <CircleCheck /> : <Info />}
          </span>
          <span className="cx-toast-text">
            <span className="cx-toast-title">{toast.title}</span>
            {toast.description && <span className="cx-toast-description">{toast.description}</span>}
          </span>
        </div>
      ))}
    </div>
  );
}

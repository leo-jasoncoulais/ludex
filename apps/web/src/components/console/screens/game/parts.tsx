import { useState, type ReactNode } from "react";
import { ChevronDown, MonitorSmartphone } from "lucide-react";
import { tn } from "@/lib/i18n";
import { Row } from "../../ui/controls";
import { Scroller } from "../../ui/scope";

/** The scrolling column every section of the game sheet lives in. */
export function SectionScroller({ children, testId }: { children: ReactNode; testId?: string }) {
  return (
    <Scroller axis="y" className="cx-game-scroll" trackClassName="cx-game-scroll-track">
      <div className="cx-game-column" data-testid={testId}>
        {children}
      </div>
    </Scroller>
  );
}

/** A titled block of the sheet. The scroller keeps room above the ring for its heading. */
export function Block({ title, description, children, wide }: { title?: string; description?: string; children: ReactNode; wide?: boolean }) {
  return (
    <section className="cx-section cx-game-block" data-wide={wide ? "true" : undefined}>
      {title && <h3 className="cx-section-title">{title}</h3>}
      {description && <p className="cx-section-description">{description}</p>}
      <div className="cx-section-body">{children}</div>
    </section>
  );
}

/** One calm sentence where a section has nothing to act on. */
export function Note({ children, tone, icon }: { children: ReactNode; tone?: "warn" | "danger"; icon?: ReactNode }) {
  return (
    <p className="cx-game-note" data-tone={tone}>
      {icon ?? <MonitorSmartphone aria-hidden="true" />}
      <span>{children}</span>
    </p>
  );
}

/**
 * Long lists stay short: the first `step` rows, then one row that reveals the
 * next page. The ring never has to cross fifty rows to reach the next block.
 */
export function useShowMore<T>(items: readonly T[], step = 6): { shown: readonly T[]; more: ReactNode } {
  const [limit, setLimit] = useState(step);
  const shown = items.length > limit ? items.slice(0, limit) : items;
  const hidden = items.length - shown.length;
  const next = Math.min(step, hidden);
  const more =
    hidden > 0 ? (
      <Row
        label={tn(next, "Show 1 more", "Show {count} more")}
        value={tn(hidden, "1 hidden", "{count} hidden")}
        icon={<ChevronDown aria-hidden="true" />}
        onPress={() => setLimit((current) => current + step)}
      />
    ) : null;
  return { shown, more };
}

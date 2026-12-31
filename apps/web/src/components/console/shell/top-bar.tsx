import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BatteryCharging, BatteryMedium, Bell, Download, Gamepad2, House, LibraryBig, Power, Search, Settings, WifiOff } from "lucide-react";
import { api } from "@/lib/api";
import { initials } from "@/lib/format";
import { t, useI18n } from "@/lib/i18n";
import { qk } from "@/lib/query-keys";
import { CONSOLE_TABS, consolePathFor, type ConsoleTab } from "@/lib/console/routes";
import { useAuth } from "@/state/auth";
import { useQueueSummary } from "@/state/downloads";
import { useConsole } from "../core/context";
import { PadGlyph } from "../ui/glyph";
import { Focusable } from "../ui/scope";

export function tabLabel(tab: ConsoleTab): string {
  switch (tab) {
    case "home":
      return t("Home");
    case "library":
      return t("Library");
    case "downloads":
      return t("Downloads");
    case "notifications":
      return t("Notifications");
    case "settings":
      return t("Settings");
  }
}

const TAB_ICONS: Record<ConsoleTab, typeof House> = {
  home: House,
  library: LibraryBig,
  downloads: Download,
  notifications: Bell,
  settings: Settings,
};

function useClock(): string {
  const { locale } = useI18n();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  try {
    return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(now);
  } catch {
    return now.toTimeString().slice(0, 5);
  }
}

/** Unread notifications, shared by the bar and the Notifications tab. */
export function useUnreadCount(): number {
  const { user } = useAuth();
  const { session } = useConsole();
  const query = useQuery({
    queryKey: qk.notifications.bell(),
    queryFn: () => api.notifications(20),
    enabled: session.online && Boolean(user),
    staleTime: 60_000,
    retry: false,
  });
  return query.data?.unreadCount ?? 0;
}

/**
 * The one navigation layer: five destinations, the bumpers that step through
 * them, and the status a player checks at a glance (downloads, network, pad,
 * clock). It sits inside each tab's focus scope, so Up from the content
 * reaches it and A on a tab opens it.
 */
export function TopBar() {
  const { nav, session, pad, openPower } = useConsole();
  const { user } = useAuth();
  const queue = useQueueSummary();
  const unread = useUnreadCount();
  const clock = useClock();
  const name = user?.username ?? "";

  return (
    <header className="cx-topbar" data-cx-topbar="true">
      <nav className="cx-tabs" aria-label={t("Console")} data-cx-group="" data-cx-contain="x">
        <PadGlyph button="lb" className="cx-tabs-bumper" />
        {CONSOLE_TABS.map((tab) => {
          const Icon = TAB_ICONS[tab];
          const current = nav.tab === tab;
          const count = tab === "downloads" ? queue.activeCount : tab === "notifications" ? unread : 0;
          return (
            <Focusable
              key={tab}
              className="cx-tab"
              data-current={current ? "true" : undefined}
              data-tab={tab}
              aria-current={current ? "page" : undefined}
              data-cx-entry={current ? "" : undefined}
              onPress={() => nav.switchTab(tab)}
            >
              <Icon className="cx-tab-icon" aria-hidden="true" />
              <span className="cx-tab-label">{tabLabel(tab)}</span>
              {count > 0 && <span className="cx-tab-count">{count}</span>}
            </Focusable>
          );
        })}
        <PadGlyph button="rb" className="cx-tabs-bumper" />
      </nav>
      <div className="cx-status" data-cx-contain="x">
        <Focusable className="cx-status-button" aria-label={t("Search")} onPress={() => nav.go(consolePathFor("search"))}>
          <Search aria-hidden="true" />
        </Focusable>
        {queue.activeCount > 0 && queue.percent !== null && (
          <span className="cx-status-item" data-testid="status-downloads">
            <Download aria-hidden="true" />
            {Math.round(queue.percent)}%
          </span>
        )}
        {!session.online && (
          <span className="cx-status-item" data-tone="warn">
            <WifiOff aria-hidden="true" />
            {t("Offline")}
          </span>
        )}
        {pad.connected && (
          <span className="cx-status-item" title={pad.name ?? undefined}>
            <Gamepad2 aria-hidden="true" />
            {session.padBattery &&
              (session.padBattery.charging ? <BatteryCharging aria-hidden="true" /> : <BatteryMedium aria-hidden="true" />)}
            {session.padBattery && `${session.padBattery.level}%`}
          </span>
        )}
        <span className="cx-clock">{clock}</span>
        <Focusable className="cx-avatar" aria-label={t("Power")} onPress={openPower}>
          {name ? initials(name) : <Power aria-hidden="true" />}
        </Focusable>
      </div>
    </header>
  );
}

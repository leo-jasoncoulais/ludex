// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InputProvider } from "@/lib/input/input-provider";
import { ToastProvider } from "@/state/toasts";
import { ConsoleProvider, type ConsoleApi } from "../core/context";
import { resetFocusProbe } from "../core/focus";
import { resetLegend } from "../core/legend";
import { Legend } from "../ui/glyph";

/* The two-pane frame, with stand-in sections made of real kit rows. jsdom has
   no layout, so Up/Down walk in DOM order; Left/Right, B and the legend are
   the screen's own rules and are pinned here: the pane follows the ring in
   the list, the URL follows the pane, B steps back one pane at a time, and
   the legend names what A does on the row under the ring. */

vi.mock("../shell/top-bar", () => ({ TopBar: () => <div data-testid="top-bar" /> }));
vi.mock("@/lib/api", () => ({
  api: { controllerProfiles: () => Promise.resolve([]) },
  tokenStore: { get: () => null },
}));

vi.mock("./settings/general", async () => {
  const { Row, ToggleRow } = await import("../ui/controls");
  const { useState } = await import("react");
  const Switch = () => {
    const [on, setOn] = useState(false);
    return <ToggleRow label="Switch" checked={on} onChange={setOn} data-testid="row-switch" />;
  };
  return {
    GeneralSection: () => (
      <>
        <Switch />
        <Row kind="info" label="Fact" value="1.0" data-testid="row-fact" />
        <Row label="Locked" disabled reason="Not here" onPress={() => undefined} data-testid="row-locked" />
        <Row kind="nav" data-verb="edit" label="Name" onPress={() => undefined} data-testid="row-edit" />
      </>
    ),
  };
});
vi.mock("./settings/display", async () => {
  const { Row, StepperRow } = await import("../ui/controls");
  const { useState } = await import("react");
  return {
    DisplaySection: () => {
      const [value, setValue] = useState(5);
      return (
        <>
          <StepperRow
            label="Safe area"
            value={`${value}%`}
            onStep={(delta) => setValue((current) => current + delta)}
            data-safe-guides=""
            data-testid="row-stepper"
          />
          <Row label="Plain" onPress={() => undefined} data-testid="row-plain" />
        </>
      );
    },
  };
});
vi.mock("./settings/audio", () => ({ AudioSection: () => <p data-testid="audio-body" /> }));
vi.mock("./settings/controllers", () => ({ ControllersSection: () => null }));
vi.mock("./settings/library", () => ({ LibrarySection: () => null }));
vi.mock("./settings/home", () => ({ HomeSection: () => null }));
vi.mock("./settings/downloads", () => ({ DownloadsSection: () => null }));
vi.mock("./settings/system", async () => {
  const { Row } = await import("../ui/controls");
  return { SystemSection: () => <Row label="Exit" onPress={() => undefined} data-testid="row-exit" /> };
});

import { SettingsScreen } from "./settings";

function key(name: string) {
  act(() => {
    fireEvent.keyDown(window, { key: name });
  });
}

const replace = vi.fn();
const back = vi.fn();
const setBackdrop = vi.fn();

function consoleApi(): ConsoleApi {
  return {
    nav: {
      tab: "settings",
      location: { surface: "settings", gameId: null, collectionId: null, section: null },
      depth: 0,
      go: vi.fn(),
      back,
      switchTab: vi.fn(),
      replace,
    },
    session: {} as ConsoleApi["session"],
    pad: { connected: true, family: "xbox", name: null, scopeOptions: {} },
    cue: vi.fn(),
    toast: vi.fn(),
    confirm: vi.fn(),
    choose: vi.fn(),
    keyboard: vi.fn(),
    openPower: vi.fn(),
    launch: vi.fn(),
    setBackdrop,
    globalShortcut: () => null,
  } as ConsoleApi;
}

function tree(section: string | null, api: ConsoleApi, client: QueryClient) {
  return (
    <QueryClientProvider client={client}>
      <ToastProvider>
        <InputProvider>
          <ConsoleProvider value={api}>
            <SettingsScreen section={section} />
            <Legend />
          </ConsoleProvider>
        </InputProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}

function mount(section: string | null = null) {
  const api = consoleApi();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(tree(section, api, client));
  return { ...view, link: (next: string | null) => view.rerender(tree(next, api, client)) };
}

const labels = () =>
  Array.from(document.querySelectorAll("[data-cx-legend] .cx-hint-label")).map((hint) => hint.textContent ?? "");
const focused = () =>
  document.activeElement?.getAttribute("data-testid") ?? document.activeElement?.getAttribute("data-section") ?? null;
const pane = () => document.querySelector(".cx-settings-pane")?.getAttribute("data-testid") ?? null;

beforeEach(() => {
  resetFocusProbe();
  resetLegend();
  replace.mockReset();
  back.mockReset();
  setBackdrop.mockReset();
});
afterEach(() => cleanup());

describe("SettingsScreen", () => {
  it("opens on the list, on the section the URL names", () => {
    mount("display");
    expect(focused()).toBe("settings-tab-display");
    expect(pane()).toBe("settings-pane-display");
    expect(screen.getByTestId("settings-tab-display").getAttribute("aria-current")).toBe("true");
    expect(labels()).toEqual(["Menu", "Search", "Back", "Open"]);
    expect(setBackdrop).toHaveBeenCalledWith(null);
    expect(replace).not.toHaveBeenCalled();
  });

  it("falls back to General for no section or an unknown one, and accepts the old ids", () => {
    const first = mount(null);
    expect(pane()).toBe("settings-pane-general");
    first.unmount();
    const second = mount("nonsense");
    expect(pane()).toBe("settings-pane-general");
    second.unmount();
    mount("controller");
    expect(pane()).toBe("settings-pane-controllers");
  });

  it("shows the section under the ring and moves the URL with it", () => {
    mount();
    key("ArrowDown");
    expect(focused()).toBe("settings-tab-display");
    expect(pane()).toBe("settings-pane-display");
    expect(replace).toHaveBeenLastCalledWith("/console/settings/display");
    key("ArrowDown");
    expect(pane()).toBe("settings-pane-audio");
    expect(replace).toHaveBeenLastCalledWith("/console/settings/audio");
    key("ArrowUp");
    key("ArrowUp");
    expect(pane()).toBe("settings-pane-general");
    expect(replace).toHaveBeenLastCalledWith("/console/settings/general");
  });

  it("steps into the rows with Right, and back to the list with B or Left", () => {
    mount();
    key("ArrowRight");
    expect(focused()).toBe("row-switch");
    expect(labels()).toEqual(["Menu", "Search", "Sections", "Turn on"]);
    key("Escape");
    expect(focused()).toBe("settings-tab-general");
    expect(back).not.toHaveBeenCalled();
    key("ArrowRight");
    key("ArrowDown");
    expect(focused()).toBe("row-fact");
    key("ArrowLeft");
    expect(focused()).toBe("settings-tab-general");
    // The pane remembers the row the ring left.
    key("ArrowRight");
    expect(focused()).toBe("row-fact");
  });

  it("leaves for Home with B from the list", () => {
    mount();
    key("Escape");
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("names what A does on each kind of row", () => {
    mount();
    key("ArrowRight");
    expect(labels().at(-1)).toBe("Turn on");
    key("ArrowDown");
    // A fact: A has nothing to do, and the legend does not pretend otherwise.
    expect(labels()).toEqual(["Menu", "Search", "Sections"]);
    key("ArrowDown");
    expect(labels().at(-1)).toBe("Why?");
    key("ArrowDown");
    expect(labels().at(-1)).toBe("Edit");
  });

  it("follows a switch that flips under the ring", async () => {
    mount();
    key("ArrowRight");
    expect(labels().at(-1)).toBe("Turn on");
    key("Enter");
    await waitFor(() => expect(labels().at(-1)).toBe("Turn off"));
    key("Enter");
    await waitFor(() => expect(labels().at(-1)).toBe("Turn on"));
  });

  it("keeps Left and Right for a stepper, and shows the safe-area marks on it", () => {
    mount("display");
    key("ArrowRight");
    expect(focused()).toBe("row-stepper");
    expect(labels()).toEqual(["Menu", "Search", "Adjust", "Sections"]);
    expect(screen.getByTestId("settings-safe-guides").querySelectorAll("[data-corner]")).toHaveLength(4);
    key("ArrowRight");
    key("ArrowRight");
    expect(screen.getByTestId("row-stepper").getAttribute("aria-valuetext")).toBe("7%");
    key("ArrowLeft");
    expect(screen.getByTestId("row-stepper").getAttribute("aria-valuetext")).toBe("6%");
    expect(focused()).toBe("row-stepper");
    key("ArrowDown");
    expect(focused()).toBe("row-plain");
    expect(screen.queryByTestId("settings-safe-guides")).toBeNull();
    expect(labels().at(-1)).toBe("Select");
    // Nothing lies right of a row, and nothing under the last one.
    key("ArrowRight");
    key("ArrowDown");
    expect(focused()).toBe("row-plain");
  });

  it("stops at the last section instead of jumping into the rows", () => {
    mount("system");
    key("ArrowDown");
    expect(focused()).toBe("settings-tab-system");
    key("ArrowLeft");
    expect(focused()).toBe("settings-tab-system");
  });

  it("opens a section and steps into it when its entry is pressed", () => {
    mount();
    act(() => {
      fireEvent.click(screen.getByTestId("settings-tab-system"));
    });
    expect(pane()).toBe("settings-pane-system");
    expect(focused()).toBe("row-exit");
    expect(replace).toHaveBeenLastCalledWith("/console/settings/system");
  });

  it("follows a link to another section", () => {
    const view = mount("general");
    view.link("system");
    expect(pane()).toBe("settings-pane-system");
    expect(focused()).toBe("settings-tab-system");
    // The link is already the URL: nothing to replace.
    expect(replace).not.toHaveBeenCalled();
  });

  it("keeps the ring in the rows when a row links to another section", () => {
    const view = mount("general");
    key("ArrowRight");
    expect(focused()).toBe("row-switch");
    view.link("system");
    expect(pane()).toBe("settings-pane-system");
    expect(focused()).toBe("row-exit");
  });
});

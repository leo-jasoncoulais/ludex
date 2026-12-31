// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InputProvider } from "@/lib/input/input-provider";
import { ToastProvider, useToast } from "@/state/toasts";
import { dialogs, dialogStore } from "../core/dialogs";
import { resetFocusProbe } from "../core/focus";
import { resetLegend } from "../core/legend";
import { Button } from "./controls";
import { DialogHost } from "./dialogs";
import { Legend } from "./glyph";
import { ScreenActiveProvider } from "../core/context";
import { FocusScope, Focusable, Overlay, Screen } from "./scope";

/* jsdom has no layout, so the ring walks in DOM order; the geometry itself is
   covered by `core/spatial.test.ts`. What is pinned here is the contract every
   screen relies on: who owns the pad, what A/B/shortcuts do, where focus goes
   when a surface opens and closes, and that the legend tells the truth. */

function key(name: string, init: KeyboardEventInit = {}) {
  act(() => {
    fireEvent.keyDown(window, { key: name, ...init });
  });
}

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

function Providers({ children }: { children: React.ReactNode }) {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <InputProvider>
          {children}
          <DialogHost />
          <Legend />
        </InputProvider>
      </ToastProvider>
    </QueryClientProvider>
  );
}

function harness(ui: React.ReactNode) {
  return render(<Providers>{ui}</Providers>);
}

const focusedLabel = () => document.activeElement?.textContent ?? null;
const legend = () =>
  Array.from(document.querySelectorAll("[data-cx-legend] .cx-hint")).map((hint) => hint.textContent ?? "");

beforeEach(() => {
  resetFocusProbe();
  resetLegend();
  dialogStore.set([]);
});
afterEach(() => cleanup());

describe("FocusScope", () => {
  it("lands on the autofocus control, moves with the arrows and presses with Enter", () => {
    const pressed = vi.fn();
    harness(
      <FocusScope id="list" onBack={null}>
        <Focusable onPress={() => pressed("one")}>One</Focusable>
        <Focusable autoFocus onPress={() => pressed("two")}>
          Two
        </Focusable>
        <Focusable onPress={() => pressed("three")}>Three</Focusable>
      </FocusScope>,
    );
    expect(focusedLabel()).toBe("Two");
    key("ArrowDown");
    expect(focusedLabel()).toBe("Three");
    key("ArrowDown");
    // No wrap: the ring stops at the edge instead of jumping across the screen.
    expect(focusedLabel()).toBe("Three");
    key("ArrowUp");
    key("ArrowUp");
    expect(focusedLabel()).toBe("One");
    key("Enter");
    expect(pressed).toHaveBeenCalledExactlyOnceWith("one");
  });

  it("runs B and the shortcut buttons, and ignores held A and B", () => {
    const back = vi.fn();
    const details = vi.fn();
    const page = vi.fn();
    const pressed = vi.fn();
    harness(
      <FocusScope
        id="shortcuts"
        onBack={back}
        shortcuts={{ x: { label: "Details", run: details }, rt: { label: "Page", run: page, repeat: true } }}
      >
        <Focusable onPress={pressed}>One</Focusable>
      </FocusScope>,
    );
    key("x");
    expect(details).toHaveBeenCalledTimes(1);
    key("x", { repeat: true });
    expect(details).toHaveBeenCalledTimes(1);
    key("PageDown");
    key("PageDown", { repeat: true });
    expect(page).toHaveBeenCalledTimes(2);
    key("Escape");
    key("Escape", { repeat: true });
    expect(back).toHaveBeenCalledTimes(1);
    key("Enter", { repeat: true });
    expect(pressed).not.toHaveBeenCalled();
  });

  it("keeps a disabled control focusable and explains instead of acting", () => {
    const pressed = vi.fn();
    harness(
      <>
        <FocusScope id="disabled" onBack={null}>
          <Focusable disabled reason="Only in the desktop app" onPress={pressed}>
            Sleep
          </Focusable>
        </FocusScope>
        <ToastProbe />
      </>,
    );
    expect(focusedLabel()).toBe("Sleep");
    expect(document.activeElement?.getAttribute("aria-disabled")).toBe("true");
    key("Enter");
    expect(pressed).not.toHaveBeenCalled();
    expect(screen.getByTestId("toasts").textContent).toContain("Only in the desktop app");
  });

  it("lets a control claim a direction before the ring moves", () => {
    const steps: string[] = [];
    harness(
      <FocusScope id="slider" onBack={null}>
        <Focusable
          onMove={(direction) => {
            if (direction !== "left" && direction !== "right") return false;
            steps.push(direction);
            return true;
          }}
        >
          Volume
        </Focusable>
        <Focusable>Next</Focusable>
      </FocusScope>,
    );
    key("ArrowRight");
    key("ArrowLeft");
    expect(steps).toEqual(["right", "left"]);
    expect(focusedLabel()).toBe("Volume");
    key("ArrowDown");
    expect(focusedLabel()).toBe("Next");
  });

  it("hands the pad to an overlay and gives focus back when it closes", () => {
    const under = vi.fn();
    function Demo({ open, onClose }: { open: boolean; onClose: () => void }) {
      return (
        <>
          <FocusScope id="screen" onBack={null}>
            <Focusable onPress={under}>First</Focusable>
            <Focusable autoFocus onPress={under}>
              Second
            </Focusable>
          </FocusScope>
          {open && (
            <Overlay id="sheet" title="Options" onClose={onClose}>
              <Button onPress={onClose}>Close</Button>
            </Overlay>
          )}
        </>
      );
    }
    const onClose = vi.fn();
    const view = harness(<Demo open={false} onClose={onClose} />);
    expect(focusedLabel()).toBe("Second");
    view.rerender(
      <Providers>
        <Demo open onClose={onClose} />
      </Providers>,
    );
    expect(focusedLabel()).toBe("Close");
    // The dialog never claims aria-modal: the gamepad loop would stand down.
    expect(screen.getByRole("dialog").getAttribute("aria-modal")).toBeNull();
    key("Enter");
    expect(under).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);
    key("Escape");
    expect(onClose).toHaveBeenCalledTimes(2);
    view.rerender(
      <Providers>
        <Demo open={false} onClose={onClose} />
      </Providers>,
    );
    // Exactly where the player was.
    expect(focusedLabel()).toBe("Second");
  });

  it("publishes a legend that matches what the buttons do", () => {
    harness(
      <FocusScope
        id="legend"
        onBack={() => undefined}
        backLabel="Close"
        confirmLabel="Play"
        shortcuts={{
          x: { label: "Details", run: () => undefined },
          lt: { label: "Page", run: () => undefined },
          rt: { label: "Page", run: () => undefined },
          y: { run: () => undefined },
        }}
      >
        <Focusable>One</Focusable>
      </FocusScope>,
    );
    // Twin triggers share one entry, an unlabelled shortcut stays out, A is last.
    expect(legend().map((entry) => entry.replace(/^.*?(Details|Page|Close|Play)$/, "$1"))).toEqual([
      "Details",
      "Page",
      "Close",
      "Play",
    ]);
  });

  it("moves the ring to the screen's target when it arrives after loading", () => {
    function Late({ ready }: { ready: boolean }) {
      return (
        <FocusScope id="late" onBack={null}>
          <Focusable>Tab</Focusable>
          {ready && <Focusable autoFocus>Tile</Focusable>}
        </FocusScope>
      );
    }
    const view = harness(<Late ready={false} />);
    expect(focusedLabel()).toBe("Tab");
    view.rerender(
      <Providers>
        <Late ready />
      </Providers>,
    );
    return vi.waitFor(() => expect(focusedLabel()).toBe("Tile"));
  });
});

describe("console dialogs", () => {
  it("opens a confirm on Cancel so a reflex A never destroys anything", async () => {
    harness(
      <FocusScope id="under" onBack={null}>
        <Focusable>Under</Focusable>
      </FocusScope>,
    );
    let answer: boolean | undefined;
    act(() => {
      void dialogs.confirm({ title: "Uninstall?", confirmLabel: "Uninstall", danger: true }).then((value) => {
        answer = value;
      });
    });
    expect(document.activeElement).toBe(screen.getByTestId("confirm-cancel"));
    key("Enter");
    await vi.waitFor(() => expect(answer).toBe(false));
    expect(focusedLabel()).toBe("Under");

    act(() => {
      void dialogs.confirm({ title: "Uninstall?", confirmLabel: "Uninstall", danger: true }).then((value) => {
        answer = value;
      });
    });
    key("ArrowDown");
    expect(document.activeElement).toBe(screen.getByTestId("confirm-accept"));
    key("Enter");
    await vi.waitFor(() => expect(answer).toBe(true));
  });

  it("resolves a picker with the chosen value, or null on B", async () => {
    harness(
      <FocusScope id="under" onBack={null}>
        <Focusable>Under</Focusable>
      </FocusScope>,
    );
    let picked: string | null | undefined;
    const open = () =>
      act(() => {
        void dialogs
          .choose({
            title: "Sort",
            value: "title",
            options: [
              { value: "title", label: "Title" },
              { value: "recent", label: "Recently played" },
            ],
          })
          .then((value) => {
            picked = value;
          });
      });
    open();
    // The current value is pre-selected.
    expect(focusedLabel()).toContain("Title");
    key("ArrowDown");
    key("Enter");
    await vi.waitFor(() => expect(picked).toBe("recent"));
    picked = undefined;
    open();
    key("Escape");
    await vi.waitFor(() => expect(picked).toBeNull());
  });

  it("types on the on-screen keyboard with the pad and with real keys", async () => {
    harness(
      <FocusScope id="under" onBack={null}>
        <Focusable>Under</Focusable>
      </FocusScope>,
    );
    let typed: string | null | undefined;
    act(() => {
      void dialogs.keyboard({ title: "Username", value: "ma" }).then((value) => {
        typed = value;
      });
    });
    const field = () => screen.getByTestId("osk-field").textContent;
    expect(field()).toBe("ma");
    // A on the focused key types it.
    const focusedKey = document.activeElement?.getAttribute("data-osk-key") ?? "";
    expect(focusedKey).toHaveLength(1);
    key("Enter");
    expect(field()).toBe(`ma${focusedKey}`);
    // Backspace deletes; with a real keyboard the letters type themselves.
    key("Backspace");
    expect(field()).toBe("ma");
    key("x");
    expect(field()).toBe("max");
    key("Backspace");
    // A pointer (or A on the ring) presses a drawn key.
    fireEvent.click(document.querySelector('[data-osk-key="r"]')!);
    expect(field()).toBe("mar");
    key("a");
    expect(field()).toBe("mara");
    // Enter after physical typing submits; it does not press the focused key.
    key("Enter");
    await vi.waitFor(() => expect(typed).toBe("mara"));
    expect(focusedLabel()).toBe("Under");
  });

  it("masks a password and cancels to null", async () => {
    harness(
      <FocusScope id="under" onBack={null}>
        <Focusable>Under</Focusable>
      </FocusScope>,
    );
    let typed: string | null | undefined;
    act(() => {
      void dialogs.keyboard({ title: "Password", value: "abc", kind: "password" }).then((value) => {
        typed = value;
      });
    });
    expect(screen.getByTestId("osk-field").textContent).toBe("•••");
    key("Escape");
    await vi.waitFor(() => expect(typed).toBeNull());
  });
});

function ToastProbe() {
  const { toasts } = useToast();
  return <div data-testid="toasts">{toasts.map((toast) => `${toast.title} ${toast.description ?? ""}`).join("|")}</div>;
}

describe("kept-alive screens", () => {
  function Tabs({ tab }: { tab: "home" | "library" }) {
    return (
      <>
        <div hidden={tab !== "home"}>
          <ScreenActiveProvider value={tab === "home"}>
            <Screen id="home" aria-label="Home" onBack={null}>
              <Focusable>Home one</Focusable>
              <Focusable>Home two</Focusable>
              <Focusable>Home three</Focusable>
            </Screen>
          </ScreenActiveProvider>
        </div>
        <div hidden={tab !== "library"}>
          <ScreenActiveProvider value={tab === "library"}>
            <Screen id="library" aria-label="Library" onBack={null}>
              <Focusable>Library one</Focusable>
              <Focusable>Library two</Focusable>
            </Screen>
          </ScreenActiveProvider>
        </div>
      </>
    );
  }

  it("gives the ring back, on the same control, to a tab that becomes active again", () => {
    const view = harness(<Tabs tab="home" />);
    key("ArrowDown");
    key("ArrowDown");
    expect(focusedLabel()).toBe("Home three");

    view.rerender(
      <Providers>
        <Tabs tab="library" />
      </Providers>,
    );
    expect(focusedLabel()).toBe("Library one");
    key("ArrowDown");
    expect(focusedLabel()).toBe("Library two");

    // Back to a tab that never unmounted: the ring is where it was left.
    view.rerender(
      <Providers>
        <Tabs tab="home" />
      </Providers>,
    );
    expect(focusedLabel()).toBe("Home three");
    key("ArrowUp");
    expect(focusedLabel()).toBe("Home two");

    view.rerender(
      <Providers>
        <Tabs tab="library" />
      </Providers>,
    );
    expect(focusedLabel()).toBe("Library two");
  });
});

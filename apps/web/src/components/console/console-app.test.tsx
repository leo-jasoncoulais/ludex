// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InputProvider } from "@/lib/input/input-provider";
import { resetConsoleDisplayStore } from "@/lib/console/display";
import { SettingsProvider } from "@/state/settings";
import { ToastProvider } from "@/state/toasts";

/**
 * The Console's boot boundary. It owns every screen a cold console can show
 * before the shell (no desktop login may ever paint here), and every one of
 * them has to be drivable with the pad alone: no text field, the on-screen
 * keyboard for the account, a pairing code for everything else.
 */
const auth = vi.hoisted(() => ({
  value: {
    ready: false,
    bootError: null as string | null,
    user: null as { id: number; username: string } | null,
    setup: { needsSetup: false, serverName: "Ludex", version: "0.4.17" },
    retryBoot: vi.fn(),
    signIn: vi.fn(),
    completeMfaSignIn: vi.fn(),
    signInWithOidc: vi.fn(),
    signOut: vi.fn(),
  },
}));
vi.mock("@/state/auth", () => ({ useAuth: () => auth.value }));

const pairing = vi.hoisted(() => ({
  create: vi.fn(),
  claim: vi.fn(),
}));
vi.mock("@/lib/api", async (original) => {
  const actual = await original<typeof import("@/lib/api")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      createDevicePairing: pairing.create,
      claimDesktopHandoff: pairing.claim,
      controllerProfiles: vi.fn().mockRejectedValue(new Error("signed out")),
    },
  };
});

vi.mock("./shell/console-shell", () => ({
  ConsoleShell: () => <div data-testid="console-shell">shell</div>,
}));
vi.mock("./screens", () => ({ renderConsoleScreen: () => null }));

import { ConsoleApp } from "./console-app";
import { dialogStore } from "./core/dialogs";
import { FIRST_RUN_KEY } from "./shell/gates";

function renderConsole() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <MemoryRouter initialEntries={["/console"]}>
      <QueryClientProvider client={client}>
        <SettingsProvider>
          <ToastProvider>
            <InputProvider>
              <ConsoleApp />
            </InputProvider>
          </ToastProvider>
        </SettingsProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

function key(name: string) {
  act(() => {
    fireEvent.keyDown(window, { key: name });
  });
}

const gate = () => document.querySelector("[data-cx-gate]")?.getAttribute("data-cx-gate") ?? null;

beforeEach(() => {
  if (!window.matchMedia) {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });
  }
  window.localStorage.clear();
  window.localStorage.setItem(FIRST_RUN_KEY, "1");
  resetConsoleDisplayStore();
  dialogStore.set([]);
  pairing.create.mockReset().mockResolvedValue({
    code: "ABC234",
    state: "state-1",
    expiresAt: new Date(Date.now() + 5 * 60_000).toISOString(),
    intervalSeconds: 2,
  });
  pairing.claim.mockReset().mockRejectedValue(new Error("pending"));
  auth.value = {
    ...auth.value,
    ready: false,
    bootError: null,
    user: null,
    setup: { needsSetup: false, serverName: "Ludex", version: "0.4.17" },
    retryBoot: vi.fn(),
    signIn: vi.fn().mockResolvedValue({ mfaRequired: false, challengeToken: null }),
    completeMfaSignIn: vi.fn().mockResolvedValue(undefined),
    signInWithOidc: vi.fn().mockResolvedValue(undefined),
  };
});
afterEach(() => cleanup());

describe("console entry gates", () => {
  it("shows its own boot frame, never the desktop login", () => {
    renderConsole();
    expect(gate()).toBe("boot");
    expect(document.querySelector(".cx-root")).not.toBeNull();
    expect(document.querySelector("input")).toBeNull();
  });

  it("names the failure and retries with A when the server does not answer", () => {
    auth.value = { ...auth.value, ready: true, bootError: "connect ECONNREFUSED" };
    renderConsole();
    expect(gate()).toBe("no-server");
    expect(screen.getByText("connect ECONNREFUSED")).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByTestId("gate-retry"));
    key("Enter");
    expect(auth.value.retryBoot).toHaveBeenCalledTimes(1);
  });

  it("shows the server address while setup is pending", () => {
    auth.value = { ...auth.value, ready: true, setup: { ...auth.value.setup, needsSetup: true } };
    renderConsole();
    expect(gate()).toBe("setup");
    expect(screen.getByTestId("gate-address").textContent).not.toBe("");
  });

  it("offers a pairing code first, then an account typed on the on-screen keyboard", async () => {
    auth.value = { ...auth.value, ready: true };
    renderConsole();
    expect(gate()).toBe("signed-out");
    await vi.waitFor(() => expect(screen.getByTestId("pairing-code").textContent).toBe("ABC234"));

    // A moves to the account form; nothing on it is a text field.
    key("Enter");
    expect(screen.getByTestId("gate-account")).toBeTruthy();
    expect(document.querySelector("input")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("gate-username"));

    // Username: A opens the keyboard, real keys type, Enter submits the field.
    key("Enter");
    expect(screen.getByTestId("osk-field")).toBeTruthy();
    for (const char of "mara") key(char);
    key("Enter");
    await vi.waitFor(() => expect(screen.getByTestId("gate-username").textContent).toContain("mara"));
    expect(screen.queryByTestId("osk-field")).toBeNull();
    // Focus comes back to the row the keyboard was opened from.
    expect(document.activeElement).toBe(screen.getByTestId("gate-username"));

    // Password: masked on the row.
    key("ArrowDown");
    key("Enter");
    for (const char of "pw1") key(char);
    key("Enter");
    await vi.waitFor(() => expect(screen.getByTestId("gate-password").textContent).toContain("•••"));
    expect(screen.getByTestId("gate-password").textContent).not.toContain("pw1");

    key("ArrowDown");
    expect(document.activeElement).toBe(screen.getByTestId("gate-sign-in"));
    key("Enter");
    await vi.waitFor(() => expect(auth.value.signIn).toHaveBeenCalledWith("mara", "pw1"));
  });

  it("refuses an empty account instead of calling the server", () => {
    auth.value = { ...auth.value, ready: true };
    renderConsole();
    key("Enter");
    fireEvent.click(screen.getByTestId("gate-sign-in"));
    expect(auth.value.signIn).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).not.toBe("");
  });

  it("asks for the verification code when the account has two-step sign-in", async () => {
    auth.value = {
      ...auth.value,
      ready: true,
      signIn: vi.fn().mockResolvedValue({ mfaRequired: true, challengeToken: "challenge-1" }),
    };
    renderConsole();
    key("Enter");
    key("Enter");
    for (const char of "mara") key(char);
    key("Enter");
    await vi.waitFor(() => expect(screen.getByTestId("gate-username").textContent).toContain("mara"));
    key("ArrowDown");
    key("Enter");
    for (const char of "pw") key(char);
    key("Enter");
    await vi.waitFor(() => expect(screen.getByTestId("gate-password").textContent).toContain("••"));
    fireEvent.click(screen.getByTestId("gate-sign-in"));
    await vi.waitFor(() => expect(screen.getByTestId("gate-code")).toBeTruthy());
    key("Enter");
    for (const char of "123456") key(char);
    key("Enter");
    await vi.waitFor(() => expect(auth.value.completeMfaSignIn).toHaveBeenCalledWith("challenge-1", "123456"));
  });

  it("B on the account form returns to pairing", () => {
    auth.value = { ...auth.value, ready: true };
    renderConsole();
    key("Enter");
    expect(screen.getByTestId("gate-account")).toBeTruthy();
    key("Escape");
    expect(screen.getByTestId("gate-pairing")).toBeTruthy();
  });

  it("runs the display step once, with steppers, then opens the shell", () => {
    window.localStorage.removeItem(FIRST_RUN_KEY);
    auth.value = { ...auth.value, ready: true, user: { id: 1, username: "mara" } };
    renderConsole();
    expect(gate()).toBe("first-run");
    const scale = screen.getByTestId("first-run-scale");
    expect(document.activeElement).toBe(scale);
    expect(scale.getAttribute("aria-valuetext")).toBe("100%");
    key("ArrowRight");
    expect(screen.getByTestId("first-run-scale").getAttribute("aria-valuetext")).toBe("110%");
    expect(document.querySelector<HTMLElement>(".cx-root")?.style.getPropertyValue("--cx-scale")).toBe("1.1");
    key("ArrowDown");
    key("ArrowRight");
    expect(document.querySelector<HTMLElement>(".cx-root")?.style.getPropertyValue("--cx-safe")).toBe("7");
    key("ArrowDown");
    key("Enter");
    expect(screen.getByTestId("console-shell")).toBeTruthy();
    expect(window.localStorage.getItem(FIRST_RUN_KEY)).toBe("1");
  });

  it("lets B skip the display step", () => {
    window.localStorage.removeItem(FIRST_RUN_KEY);
    auth.value = { ...auth.value, ready: true, user: { id: 1, username: "mara" } };
    renderConsole();
    key("Escape");
    expect(screen.getByTestId("console-shell")).toBeTruthy();
  });

  it("opens the shell for a signed-in player", () => {
    auth.value = { ...auth.value, ready: true, user: { id: 1, username: "mara" } };
    renderConsole();
    expect(screen.getByTestId("console-shell")).toBeTruthy();
    expect(gate()).toBeNull();
  });
});

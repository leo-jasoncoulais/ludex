import { expect, test, type Page } from "@playwright/test";

import type { FakePad } from "../pad";
import {
  bootConsole,
  expectLegend,
  expectRing,
  expectSurface,
  hasSession,
  oskType,
  oskValue,
  ring,
  settle,
  step,
  waitForRing,
  walkTo,
  watchConsoleExcept,
} from "./console-helpers";
import { watchConsole } from "./helpers";

/**
 * Everything the Console shows before the shell: the pairing code, the account
 * sign-in typed on the on-screen keyboard, the first-launch display step, and
 * the gates for a server that is away, not set up, or unreachable.
 *
 * A console boots cold with a pad and nothing else, so the sign-in tests count
 * `keydown` events from before the bundle loads and require zero.
 */

const USERNAME = "admin";
const PASSWORD = "E2E-Password-123";

const OSK_LEGEND = {
  x: "Delete",
  y: "Space",
  lb: "Shift",
  rb: "Symbols",
  b: "Cancel",
  a: "Type",
};

/** Counts physical key presses from the first document on. */
async function countKeys(page: Page): Promise<() => Promise<number>> {
  await page.addInitScript(() => {
    const state = window as unknown as { __cxKeys: number };
    state.__cxKeys = 0;
    window.addEventListener("keydown", () => (state.__cxKeys += 1), true);
  });
  return () => page.evaluate(() => (window as unknown as { __cxKeys: number }).__cxKeys);
}

async function rootVar(page: Page, name: string): Promise<string> {
  return page.locator(".cx-root").evaluate((root, property) => getComputedStyle(root).getPropertyValue(property).trim(), name);
}

async function gate(page: Page): Promise<string | null> {
  return page.locator(".cx-root").getAttribute("data-cx-gate");
}

/** Opens the account form from the pairing gate. */
async function openAccountGate(page: Page, pad: FakePad): Promise<void> {
  await expect(page.getByTestId("gate-pairing")).toBeVisible();
  await waitForRing(page);
  expect((await ring(page)).testId).toBe("gate-use-account");
  await pad.tap("a");
  await expect(page.getByTestId("gate-account")).toBeVisible();
  await waitForRing(page);
  expect((await ring(page)).testId).toBe("gate-username");
}

/** A on the focused row opens the keyboard; type; Start submits it. */
async function fillFocusedField(page: Page, pad: FakePad, text: string, submitLabel = "Done"): Promise<void> {
  await pad.tap("a");
  await expect(page.getByTestId("osk-field")).toBeVisible();
  await waitForRing(page);
  await expectLegend(page, { ...OSK_LEGEND, start: submitLabel });
  await oskType(page, pad, text);
  await pad.tap("start");
  await expect(page.getByTestId("osk-field")).toHaveCount(0);
  await waitForRing(page);
}

test.describe("console gates", () => {
  test("signed out: a pairing code, the address to type it at, and a way to an account", async ({ page, baseURL }) => {
    const errors = watchConsole(page);
    const pad = await bootConsole(page, "", { signedOut: true });

    await expect(page.getByTestId("gate-pairing")).toBeVisible();
    expect(await gate(page)).toBe("signed-out");
    // The desktop login never shows inside the Console.
    await expect(page.locator("input")).toHaveCount(0);

    const code = page.getByTestId("pairing-code");
    await expect(code).toHaveText(/^[A-Z0-9]{6}$/);
    await expect(page.getByTestId("gate-address")).toHaveText(new URL(baseURL ?? "").host);
    await expect(page.getByRole("status")).toContainText(/Code valid for \d+ minutes?/);

    await waitForRing(page);
    expect((await ring(page)).testId).toBe("gate-use-account");
    // Nothing to go back to, and no shell shortcuts before the shell exists.
    await expectLegend(page, { a: "Select" });
    await expectRing(page, "pairing gate");
    await pad.tap("b");
    await pad.tap("start");
    await pad.tap("y");
    await settle(page);
    await expect(page.getByTestId("gate-pairing")).toBeVisible();
    await expect(page.getByTestId("power-menu")).toHaveCount(0);

    // The account form, and B back to the code.
    await pad.tap("a");
    await expect(page.getByTestId("gate-account")).toBeVisible();
    await waitForRing(page);
    await expectLegend(page, { b: "Pair with a code instead", a: "Select" });
    await pad.tap("b");
    await expect(page.getByTestId("gate-pairing")).toBeVisible();
    await expect(code).toHaveText(/^[A-Z0-9]{6}$/);

    errors.assertClean();
  });

  test("pairing: approving the code on another device signs this one in, with no key pressed", async ({ page, request }) => {
    const errors = watchConsole(page);
    const keys = await countKeys(page);
    const pad = await bootConsole(page, "", { signedOut: true });

    const code = page.getByTestId("pairing-code");
    await expect(code).toHaveText(/^[A-Z0-9]{6}$/);
    const value = (await code.textContent()) ?? "";

    // The "other device": an already signed-in session approves the code.
    const approval = await request.post("/api/auth/device/approve", {
      headers: { Authorization: `Bearer ${process.env.LUDEX_E2E_TOKEN ?? ""}` },
      data: { code: value },
    });
    expect(approval.ok(), `approve answered ${approval.status()}`).toBe(true);

    // The console polls the claim, exchanges it and lands on the first-launch step.
    await expect(page.getByTestId("gate-first-run")).toBeVisible({ timeout: 30_000 });
    await waitForRing(page);
    await walkTo(page, pad, page.getByTestId("first-run-continue"));
    await pad.tap("a");
    await expectSurface(page, "home");
    expect(await hasSession(page)).toBe(true);
    expect(await keys(), "no physical key was pressed").toBe(0);

    errors.assertClean();
  });

  test("account sign-in typed entirely on the on-screen keyboard with the pad", async ({ page }) => {
    test.setTimeout(180_000);
    // One refused sign-in is part of the story; nothing else may fail.
    const errors = watchConsoleExcept(page, /status of 401/);
    const keys = await countKeys(page);
    const pad = await bootConsole(page, "", { signedOut: true });
    await openAccountGate(page, pad);

    // Pressing Sign in with nothing typed explains itself and calls nothing.
    await walkTo(page, pad, page.getByTestId("gate-sign-in"));
    await pad.tap("a");
    await expect(page.getByRole("alert")).toHaveText("Enter your username and password.");
    await walkTo(page, pad, page.getByTestId("gate-username"));

    // Username.
    await fillFocusedField(page, pad, USERNAME);
    expect((await ring(page)).testId, "the ring returns to the row that opened the keyboard").toBe("gate-username");
    await expect(page.getByTestId("gate-username").locator(".cx-row-value")).toHaveText(USERNAME);

    // A wrong password first: the gate says so and stays.
    await step(page, pad, "down");
    expect((await ring(page)).testId).toBe("gate-password");
    await fillFocusedField(page, pad, "nope");
    await expect(page.getByTestId("gate-password").locator(".cx-row-value")).toHaveText("••••");
    await walkTo(page, pad, page.getByTestId("gate-sign-in"));
    await pad.tap("a");
    const alert = page.getByRole("alert");
    await expect(alert).toBeVisible();
    await expect(alert).not.toHaveText("Enter your username and password.");
    await expect(page.getByTestId("gate-account")).toBeVisible();
    await expect(page.getByTestId("gate-sign-in")).toContainText("Sign in");
    expect(await hasSession(page)).toBe(false);

    // Fix it: the keyboard reopens on the old value, X deletes, then the real one.
    await walkTo(page, pad, page.getByTestId("gate-password"));
    await pad.tap("a");
    await expect(page.getByTestId("osk-field")).toBeVisible();
    await waitForRing(page);
    expect(await oskValue(page)).toBe("••••");
    for (let index = 0; index < 4; index += 1) await pad.tap("x");
    await expect(page.getByTestId("osk-field")).toHaveAttribute("data-empty", "true");
    await oskType(page, pad, PASSWORD);
    expect(await oskValue(page)).toBe("•".repeat(PASSWORD.length));
    // The eye shows what was typed, on demand only.
    await walkTo(page, pad, page.locator(".cx-osk-reveal"));
    await pad.tap("a");
    expect(await oskValue(page)).toBe(PASSWORD);
    await pad.tap("a");
    expect(await oskValue(page)).toBe("•".repeat(PASSWORD.length));
    await pad.tap("start");
    await expect(page.getByTestId("osk-field")).toHaveCount(0);
    await waitForRing(page);

    await walkTo(page, pad, page.getByTestId("gate-sign-in"));
    await pad.tap("a");

    // Signed in: the one first-launch step, then Home.
    await expect(page.getByTestId("gate-first-run")).toBeVisible({ timeout: 30_000 });
    await waitForRing(page);
    expect((await ring(page)).testId).toBe("first-run-scale");
    await walkTo(page, pad, page.getByTestId("first-run-continue"));
    await pad.tap("a");
    await expectSurface(page, "home");
    expect(await keys(), "no physical key was pressed").toBe(0);
    expect(errors.expectedCount(), "exactly the wrong password was refused").toBe(1);

    // The session survives a reload, and the step does not come back.
    await page.reload();
    await expectSurface(page, "home");
    await expect(page.getByTestId("gate-first-run")).toHaveCount(0);

    errors.assertClean();
  });

  test("the on-screen keyboard: shift, lock, symbols, space, delete, cancel, physical keys", async ({ page }) => {
    const errors = watchConsole(page);
    const pad = await bootConsole(page, "", { signedOut: true });
    await openAccountGate(page, pad);

    await pad.tap("a");
    const field = page.getByTestId("osk-field");
    await expect(field).toBeVisible();
    await waitForRing(page);
    await expect(field).toHaveAttribute("data-empty", "true");
    await expectLegend(page, { ...OSK_LEGEND, start: "Done" });
    await expectRing(page, "keyboard");
    await expect(page.locator("input, textarea, [contenteditable]")).toHaveCount(0);
    const key = (char: string) => page.locator(`[data-osk-key="${char}"]`);

    // Shift is one-shot: one capital, then lowercase again.
    await pad.tap("lb");
    await expect(key("Q")).toHaveCount(1);
    await oskType(page, pad, "L");
    await expect(key("q")).toHaveCount(1);
    await oskType(page, pad, "u");
    expect(await oskValue(page)).toBe("Lu");

    // Shift twice locks; a third press releases.
    await pad.tap("lb");
    await pad.tap("lb");
    await oskType(page, pad, "DE");
    await expect(key("Q")).toHaveCount(1);
    await pad.tap("lb");
    await expect(key("q")).toHaveCount(1);
    expect(await oskValue(page)).toBe("LuDE");

    // Symbols and back; Y is the space bar; X deletes and repeats when held.
    await pad.tap("rb");
    await expect(key("#")).toHaveCount(1);
    await pad.tap("rb");
    await expect(key("q")).toHaveCount(1);
    await oskType(page, pad, "x 9#");
    expect(await oskValue(page)).toBe("LuDEx 9#");
    await pad.tap("x");
    expect(await oskValue(page)).toBe("LuDEx 9");
    // A held button is one press: the pad loop repeats directions only.
    await pad.hold("x", 900);
    expect(await oskValue(page)).toBe("LuDEx ");
    for (let index = 0; index < 6; index += 1) await pad.tap("x");
    await expect(field).toHaveAttribute("data-empty", "true");

    // The keys are reachable one by one and the ring stays on the keyboard.
    await waitForRing(page);
    for (const direction of ["left", "left", "up", "up", "up", "right", "down", "down", "down", "down", "down"] as const) {
      await step(page, pad, direction);
      expect((await ring(page)).id, `after ${direction}`).toMatch(/key:|osk-done|label:/);
    }
    await expectRing(page, "keyboard after moves");

    // B cancels: the row keeps what it had.
    await oskType(page, pad, "zz");
    await pad.tap("b");
    await expect(field).toHaveCount(0);
    await waitForRing(page);
    expect((await ring(page)).testId).toBe("gate-username");
    await expect(page.getByTestId("gate-username").locator(".cx-row-value")).toHaveText("Not set");

    // A physical keyboard types straight in, and Enter then submits.
    await pad.tap("a");
    await expect(field).toBeVisible();
    await waitForRing(page);
    await page.keyboard.type("Ada L");
    expect(await oskValue(page)).toBe("Ada L");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Backspace");
    expect(await oskValue(page)).toBe("Ada");
    await page.keyboard.press("Enter");
    await expect(field).toHaveCount(0);
    await expect(page.getByTestId("gate-username").locator(".cx-row-value")).toHaveText("Ada");

    // The Done key does what Start does.
    await pad.tap("a");
    await expect(field).toBeVisible();
    await waitForRing(page);
    await oskType(page, pad, "9");
    await walkTo(page, pad, page.getByTestId("osk-done"));
    await pad.tap("a");
    await expect(field).toHaveCount(0);
    await expect(page.getByTestId("gate-username").locator(".cx-row-value")).toHaveText("Ada9");

    errors.assertClean();
  });

  test("first launch: UI scale and safe area change the real frame, B skips, it does not show again", async ({ page }) => {
    const errors = watchConsole(page);
    const pad = await bootConsole(page, "", { firstRun: true });

    await expect(page.getByTestId("gate-first-run")).toBeVisible();
    expect(await gate(page)).toBe("first-run");
    await waitForRing(page);
    expect((await ring(page)).testId).toBe("first-run-scale");
    await expectLegend(page, { b: "Skip", a: "Select" });
    expect(await rootVar(page, "--cx-scale")).toBe("1");
    expect(await rootVar(page, "--cx-safe")).toBe("5");

    const scale = page.getByTestId("first-run-scale");
    const safe = page.getByTestId("first-run-safe");
    const titleSize = () => page.locator(".cx-gate-title").evaluate((title) => Number.parseFloat(getComputedStyle(title).fontSize));
    const base = await titleSize();

    // Left and right step the value in place; the ring does not leave the row.
    await step(page, pad, "right");
    expect(await rootVar(page, "--cx-scale")).toBe("1.1");
    await expect(scale).toHaveAttribute("aria-valuetext", "110%");
    expect(await titleSize()).toBeCloseTo(base * 1.1, 1);
    await step(page, pad, "right");
    expect(await rootVar(page, "--cx-scale"), "the stepper stops at its end").toBe("1.1");
    await step(page, pad, "left", 2);
    expect(await rootVar(page, "--cx-scale")).toBe("0.9");
    await expect(scale).toHaveAttribute("aria-valuetext", "90%");
    expect(await titleSize()).toBeCloseTo(base * 0.9, 1);
    expect((await ring(page)).testId).toBe("first-run-scale");
    // A steps forward.
    await pad.tap("a");
    await settle(page);
    expect(await rootVar(page, "--cx-scale")).toBe("1");

    // The four corner marks sit exactly on the safe-area edge.
    const guide = () =>
      page.locator(".cx-safe-guide").evaluate((element) => {
        const rect = element.getBoundingClientRect();
        return { left: rect.left / window.innerWidth, top: rect.top / window.innerHeight, corners: element.children.length };
      });
    expect((await guide()).corners).toBe(4);
    expect((await guide()).left).toBeCloseTo(0.05, 3);

    await step(page, pad, "down");
    expect((await ring(page)).testId).toBe("first-run-safe");
    await step(page, pad, "right");
    expect(await rootVar(page, "--cx-safe")).toBe("7");
    await expect(safe).toHaveAttribute("aria-valuetext", "7%");
    expect((await guide()).left).toBeCloseTo(0.07, 3);
    expect((await guide()).top).toBeCloseTo(0.07, 3);
    await step(page, pad, "right", 2);
    expect(await rootVar(page, "--cx-safe"), "the stepper stops at its end").toBe("9");
    expect((await guide()).left).toBeCloseTo(0.09, 3);
    await expectRing(page, "first run at the widest safe area");
    await step(page, pad, "left");
    expect(await rootVar(page, "--cx-safe")).toBe("7");

    // B skips, and what was chosen is what the shell draws.
    await pad.tap("b");
    await expectSurface(page, "home");
    expect(await rootVar(page, "--cx-scale")).toBe("1");
    expect(await rootVar(page, "--cx-safe")).toBe("7");
    expect(await page.evaluate(() => window.localStorage.getItem("ludex.console.firstRunDone"))).toBe("1");

    await page.reload();
    await expectSurface(page, "home");
    await expect(page.getByTestId("gate-first-run")).toHaveCount(0);
    expect(await rootVar(page, "--cx-safe"), "the choice is stored on the device").toBe("7");

    errors.assertClean();
  });

  test("no server: the gate says so and Try again boots once it answers", async ({ page }) => {
    // The refused boot request is the subject of the test.
    const errors = watchConsoleExcept(page, /Failed to load resource|ERR_CONNECTION_REFUSED/);
    let down = true;
    await page.route("**/api/setup/status", (route) => (down ? route.abort("connectionrefused") : route.continue()));
    const pad = await bootConsole(page, "", { signedOut: true });

    await expect(page.locator(".cx-root")).toHaveAttribute("data-cx-gate", "no-server");
    await expect(page.locator(".cx-gate-title")).toHaveText("The server did not answer");
    await waitForRing(page);
    expect((await ring(page)).testId).toBe("gate-retry");
    await expectLegend(page, { a: "Select" });
    await expectRing(page, "no-server gate");

    // Still down: the gate comes back.
    await pad.tap("a");
    await expect(page.locator(".cx-root")).toHaveAttribute("data-cx-gate", "no-server");
    await waitForRing(page);

    down = false;
    await pad.tap("a");
    await expect(page.getByTestId("gate-pairing")).toBeVisible();
    errors.assertClean();
  });

  test("setup pending: the console points at the server instead of offering the wizard", async ({ page, baseURL }) => {
    const errors = watchConsole(page);
    // The harness's setup server is used up by `04-setup`; the status answer
    // is the one thing substituted here.
    let pending = true;
    await page.route("**/api/setup/status", async (route) => {
      if (!pending) return route.continue();
      await route.fulfill({ json: { needsSetup: true, serverName: "Ludex E2E", version: "0.0.0" } });
    });
    const pad = await bootConsole(page, "", { signedOut: true });

    await expect(page.locator(".cx-root")).toHaveAttribute("data-cx-gate", "setup");
    await expect(page.getByTestId("gate-address")).toHaveText(new URL(baseURL ?? "").host);
    await expect(page.locator("input")).toHaveCount(0);
    await waitForRing(page);
    expect((await ring(page)).testId).toBe("gate-retry");

    pending = false;
    await pad.tap("a");
    await expect(page.getByTestId("gate-pairing")).toBeVisible();

    errors.assertClean();
  });

  test("offline and signed out: the offline gate, then pairing when the network returns", async ({ page, context }) => {
    const pad = await bootConsole(page, "", { signedOut: true });
    await expect(page.getByTestId("gate-pairing")).toBeVisible();

    await context.setOffline(true);
    await expect(page.locator(".cx-root")).toHaveAttribute("data-cx-gate", "offline");
    await expect(page.locator(".cx-gate-title")).toHaveText("This device is offline.");
    await waitForRing(page);
    expect((await ring(page)).testId).toBe("gate-retry");
    await expectRing(page, "offline gate");
    await pad.tap("a");
    await expect(page.locator(".cx-root")).toHaveAttribute("data-cx-gate", /offline|no-server/);

    await context.setOffline(false);
    await waitForRing(page);
    if ((await gate(page)) === "no-server") await pad.tap("a");
    await expect(page.getByTestId("gate-pairing")).toBeVisible();
    await expect(page.getByTestId("pairing-code")).toHaveText(/^[A-Z0-9]{6}$/);
  });
});

import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import type { FakePad } from "../pad";
import { installNativeBridge, type NativeSeedJob } from "../native";
import { watchConsole } from "./helpers";
import {
  FAVOURITES,
  bootConsole,
  expectLegend,
  expectSurface,
  legendMap,
  ring,
  ringId,
  seedConsoleLibrary,
  settle,
  shelfGames,
  step,
  waitForRing,
  walkTo,
} from "./console-helpers";

/**
 * Downloads, Notifications and Settings, driven with the pad.
 *
 * Downloads exist on the desktop only, so the queue is the Tauri bridge of
 * `e2e/native.ts` seeded with jobs; every press still goes through the real
 * screen, the real download state and the real input loop. Notifications are
 * real server rows: other accounts send the admin a friend request.
 */

const auth = (token = process.env.LUDEX_E2E_TOKEN ?? "") => ({ Authorization: `Bearer ${token}` });
const toast = (page: Page, text: string) => page.getByTestId("console-toast").filter({ hasText: text });
const overlay = (page: Page) => page.locator(".cx-overlay").last();

async function desktopWithQueue(page: Page, request: APIRequestContext) {
  const games = await shelfGames(request, FAVOURITES.prefix);
  const jobs: NativeSeedJob[] = [
    { jobId: "j-live", gameId: games[2].id, phase: "downloading", speedBps: 2_000_000 },
    { jobId: "j-q1", gameId: games[3].id, phase: "queued" },
    { jobId: "j-q2", gameId: games[4].id, phase: "queued" },
    { jobId: "j-q3", gameId: games[5].id, phase: "queued" },
    { jobId: "j-done", gameId: games[0].id, phase: "done" },
    { jobId: "j-err", gameId: games[6].id, phase: "error", lastError: "The server closed the connection." },
  ];
  const bridge = await installNativeBridge(page, {
    serverUrl: process.env.LUDEX_E2E_BASE_URL ?? "",
    token: process.env.LUDEX_E2E_TOKEN ?? "",
    installed: [{ gameId: games[0].id, title: games[0].title }],
    jobs,
  });
  return { bridge, games };
}

/** Test ids of the queue rows, top to bottom. */
const queueOrder = (page: Page) =>
  page.getByTestId("downloads-queue").locator("[data-testid^='downloads-row-']").evaluateAll((rows) => rows.map((row) => row.getAttribute("data-testid")));

/** The badge of a top-bar tab ("" when it has none). */
async function tabBadge(page: Page, tab: string): Promise<string> {
  return page.evaluate((id) => {
    const node = document.querySelector(`.cx-topbar [data-tab="${id}"]`);
    return (node?.textContent ?? "").replace(/\D/g, "");
  }, tab);
}

/** Walks Down from the ring until it stops, returning the id of every stop. */
async function walkDownAll(page: Page, pad: FakePad, limit = 40): Promise<{ ids: string[]; offScreen: string[] }> {
  const ids: string[] = [];
  const offScreen: string[] = [];
  for (let index = 0; index < limit; index += 1) {
    const here = await ring(page);
    if (ids.at(-1) === here.id) break;
    ids.push(here.id);
    if (!here.onScreen) offScreen.push(here.id);
    await step(page, pad, "down");
  }
  return { ids, offScreen };
}

const SECTIONS = ["general", "display", "audio", "controllers", "library", "home", "downloads", "system"] as const;

test.describe("console downloads, notifications and settings", () => {
  test.beforeAll(async () => {
    await seedConsoleLibrary();
  });

  // The language and the Home layout follow the account: put both back, so a
  // failure here cannot leave the next spec on a French or rearranged Console.
  test.afterEach(async ({ request }) => {
    await request.patch("/api/account/profile", { headers: auth(), data: { locale: null } });
    await request.delete("/api/account/preferences", { headers: auth() });
  });

  /* -------------------------------- downloads ------------------------------- */

  test("downloads in a browser: says where installs live and leads back to the library", async ({ page }) => {
    const errors = watchConsole(page);
    const pad = await bootConsole(page, "/downloads");
    await expectSurface(page, "downloads");
    await expect(page.getByRole("heading", { name: "Downloads live on the desktop" })).toBeVisible();
    expect((await ring(page)).label).toBe("Open the library");
    await expectLegend(page, { start: "Menu", y: "Search", b: "Back", a: "Select" });
    await pad.tap("a");
    await expectSurface(page, "library");
    errors.assertClean();
  });

  test("downloads on a device: pause and resume, reorder with the triggers, options, clear history, cancel", async ({ page, request }) => {
    test.setTimeout(90_000);
    const errors = watchConsole(page);
    const { bridge, games } = await desktopWithQueue(page, request);
    const pad = await bootConsole(page, "/downloads");
    await expectSurface(page, "downloads");

    // The running install leads; the tab counts what is not finished.
    await expect(page.getByTestId("downloads-hero-title")).toHaveText(games[2].title);
    expect(await tabBadge(page, "downloads")).toBe("4");
    expect((await ring(page)).testId).toBe("downloads-hero-toggle");
    await expectLegend(page, { start: "Menu", y: "Search", x: "Pause", b: "Back", a: "Select" });

    // A on the button pauses. A paused install waits in the queue: the next
    // one takes the top, and the ring follows the job it acted on.
    await pad.tap("a");
    await expect.poll(() => bridge.callCount("pause_install")).toBe(1);
    await expect(page.getByTestId("downloads-row-j-live")).toContainText("Paused");
    await expect(page.getByTestId("downloads-hero-title")).toHaveText(games[3].title);
    await settle(page);
    const paused = await ring(page);
    expect(paused.testId, "the ring followed the paused install").toBe("downloads-row-j-live");
    expect(paused.onScreen).toBe(true);
    await expect.poll(async () => (await legendMap(page)).x).toBe("Resume");
    // X acts on the job under the ring: resume, and it leads again.
    await pad.tap("x");
    await expect.poll(() => bridge.callCount("resume_install")).toBe(1);
    await expect(page.getByTestId("downloads-hero-title")).toHaveText(games[2].title);
    await expect(page.getByTestId("downloads-row-j-live")).toHaveCount(0);
    await settle(page);
    expect((await ring(page)).testId, "the ring is on the running install again").toMatch(/^downloads-hero-/);
    expect(await bridge.callCount("pause_install")).toBe(1);

    // The queue: RT moves a waiting install down, LT back up; the ring rides along.
    expect(await queueOrder(page)).toEqual(["downloads-row-j-q1", "downloads-row-j-q2", "downloads-row-j-q3"]);
    await walkTo(page, pad, page.getByTestId("downloads-row-j-q1"));
    await expectLegend(page, { start: "Menu", y: "Search", x: "Pause", rt: "Move down", b: "Back", a: "Options" });
    await pad.tap("rt");
    await expect.poll(() => queueOrder(page)).toEqual(["downloads-row-j-q2", "downloads-row-j-q1", "downloads-row-j-q3"]);
    await settle(page);
    const moved = await ring(page);
    expect(moved.testId).toBe("downloads-row-j-q1");
    expect(moved.onScreen).toBe(true);
    await expectLegend(page, { start: "Menu", y: "Search", x: "Pause", lt: "Move up", rt: "Move down", b: "Back", a: "Options" });
    await pad.tap("lt");
    await expect.poll(() => queueOrder(page)).toEqual(["downloads-row-j-q1", "downloads-row-j-q2", "downloads-row-j-q3"]);
    expect(await bridge.callCount("reorder_install_job")).toBe(2);
    expect((await ring(page)).testId).toBe("downloads-row-j-q1");

    // A on a row: its options, as a sheet. B closes and gives the ring back.
    await pad.tap("a");
    await expect(overlay(page)).toBeVisible();
    await waitForRing(page);
    await expectLegend(page, { b: "Back", a: "Select" });
    const options = await overlay(page).locator("[data-cx-focus]").evaluateAll((rows) => rows.map((row) => (row.textContent ?? "").trim()));
    expect(options.length).toBeGreaterThanOrEqual(2);
    expect(options.join(" | ")).toContain("Pause");
    await pad.tap("b");
    await expect(page.locator(".cx-overlay")).toHaveCount(0);
    await waitForRing(page);
    expect((await ring(page)).testId).toBe("downloads-row-j-q1");

    // History: a failed install offers a way forward on X.
    await walkTo(page, pad, page.getByTestId("downloads-row-j-err"));
    expect((await ring(page)).onScreen).toBe(true);
    expect((await legendMap(page)).x).toBe("Resume");
    expect((await legendMap(page)).a).toBe("Options");

    // Clear history asks first, opening on Cancel.
    await walkTo(page, pad, page.getByTestId("downloads-clear"));
    await pad.tap("a");
    await expect(page.getByTestId("confirm-cancel")).toBeFocused();
    await pad.tap("a");
    await expect(page.getByTestId("confirm-cancel")).toHaveCount(0);
    await expect(page.getByTestId("downloads-row-j-done")).toHaveCount(1);
    expect(await bridge.callCount("clear_finished_install_jobs")).toBe(0);
    await waitForRing(page);
    await pad.tap("a");
    await expect(page.getByTestId("confirm-cancel")).toBeFocused();
    await walkTo(page, pad, page.getByTestId("confirm-accept"), { order: "horizontal" });
    await pad.tap("a");
    await expect(toast(page, "Finished downloads cleared")).toBeVisible();
    await expect(page.getByTestId("downloads-history")).toHaveCount(0);
    await expect(page.getByTestId("downloads-clear")).toHaveCount(0);
    // The button is gone: its neighbour inherits the ring, not the top bar.
    await waitForRing(page);
    expect((await ring(page)).testId, "the ring stayed in the list").toBe("downloads-row-j-q3");

    // Cancel the running install: a confirmation again, then one native call.
    await walkTo(page, pad, page.getByTestId("downloads-hero-cancel"));
    await pad.tap("a");
    await expect(page.getByTestId("confirm-cancel")).toBeFocused();
    await expect(overlay(page)).toContainText(games[2].title);
    await pad.tap("b");
    await expect(page.getByTestId("confirm-cancel")).toHaveCount(0);
    expect(await bridge.callCount("cancel_install")).toBe(0);
    await waitForRing(page);
    await pad.tap("a");
    await expect(page.getByTestId("confirm-cancel")).toBeFocused();
    await walkTo(page, pad, page.getByTestId("confirm-accept"), { order: "horizontal" });
    await pad.tap("a");
    await expect.poll(() => bridge.callCount("cancel_install")).toBe(1);
    await expect(page.getByTestId("downloads-hero-title")).not.toHaveText(games[2].title);
    await waitForRing(page);

    // B leaves for Home.
    await pad.tap("b");
    await expectSurface(page, "home");
    errors.assertClean();
  });

  /* ------------------------------ notifications ----------------------------- */

  test.describe("notifications", () => {
    const senders: string[] = [];

    test.beforeAll(async ({ request }) => {
      // Start from "all read", then three accounts ask the admin to be friends.
      await request.post("/api/notifications/read-all", { headers: auth() });
      const stamp = Date.now().toString(36);
      for (const index of [1, 2, 3]) {
        const username = `pad${stamp}${index}`;
        const password = "E2E-Friend-Password-1";
        const created = await request.post("/api/users", { headers: auth(), data: { username, password } });
        expect(created.ok(), await created.text()).toBe(true);
        const login = await request.post("/api/auth/login", { data: { username, password } });
        expect(login.ok()).toBe(true);
        const { token } = (await login.json()) as { token: string };
        const asked = await request.post("/api/friends/requests", { headers: auth(token), data: { username: "admin" } });
        expect(asked.ok(), await asked.text()).toBe(true);
        senders.push(username);
      }
    });

    const unreadOnServer = async (request: APIRequestContext) => {
      const response = await request.get("/api/notifications?limit=5", { headers: auth() });
      return ((await response.json()) as { unreadCount: number }).unreadCount;
    };

    test("unread first; A marks one as read, X marks them all; an install line opens Downloads", async ({ page, request }) => {
      const errors = watchConsole(page);
      await desktopWithQueue(page, request);
      const pad = await bootConsole(page);
      await expectSurface(page, "home");
      // The bell counts before the screen is opened.
      await expect.poll(() => tabBadge(page, "notifications")).toBe("3");

      await step(page, pad, "rb", 3);
      await expectSurface(page, "notifications");
      await expect(page.getByTestId("notifications-unread")).toContainText("3");

      // The newest is on top and holds the ring; the preview is about it.
      const newest = await ring(page);
      expect(newest.testId).toMatch(/^notification-\d+$/);
      expect(newest.label).toBe(`Unread: ${senders[2]} sent you a friend request`);
      await expect(page.getByTestId("notifications-preview")).toContainText(senders[2]);
      await expectLegend(page, { start: "Menu", y: "Search", x: "Mark all as read (3)", b: "Back", a: "Mark as read" });

      // A: this one is read, here and on the server.
      await pad.tap("a");
      await expect.poll(async () => (await ring(page)).label).toBe(`${senders[2]} sent you a friend request`);
      await expectLegend(page, { start: "Menu", y: "Search", x: "Mark all as read (2)", b: "Back" });
      await expect.poll(() => unreadOnServer(request)).toBe(2);
      await expect.poll(() => tabBadge(page, "notifications")).toBe("2");

      // Down: the preview follows the ring.
      await step(page, pad, "down");
      expect((await ring(page)).label).toBe(`Unread: ${senders[1]} sent you a friend request`);
      await expect(page.getByTestId("notifications-preview")).toContainText(senders[1]);

      // X: everything is read.
      await pad.tap("x");
      await expect(toast(page, "2 notifications marked as read")).toBeVisible();
      await expect.poll(() => unreadOnServer(request)).toBe(0);
      await expectLegend(page, { start: "Menu", y: "Search", b: "Back" });
      await expect.poll(() => tabBadge(page, "notifications")).toBe("");
      expect((await ring(page)).label, "the ring did not move").toBe(`${senders[1]} sent you a friend request`);

      // What this device did is listed under the server's notifications.
      const failed = page.getByTestId("activity-job:j-err");
      await walkTo(page, pad, failed);
      expect((await ring(page)).onScreen).toBe(true);
      await expect(failed).toContainText("failed to install");
      expect((await legendMap(page)).a).toBe("Open");
      await pad.tap("a");
      await expectSurface(page, "downloads");

      // B from a tab is Home.
      await pad.tap("b");
      await expectSurface(page, "home");
      errors.assertClean();
    });
  });

  /* --------------------------------- settings ------------------------------- */

  test("settings: every section opens from the list, every row is reachable, B goes back to the list", async ({ page }) => {
    test.setTimeout(150_000);
    const errors = watchConsole(page);
    const pad = await bootConsole(page, "/settings");
    await expectSurface(page, "settings");
    expect((await ring(page)).testId).toBe("settings-tab-general");
    await expectLegend(page, { start: "Menu", y: "Search", b: "Back", a: "Open" });

    for (const [index, section] of SECTIONS.entries()) {
      if (index > 0) await step(page, pad, "down");
      const tab = page.getByTestId(`settings-tab-${section}`);
      const pane = page.getByTestId(`settings-pane-${section}`);
      // Moving along the list is enough: the pane and the URL follow.
      expect((await ring(page)).testId).toBe(`settings-tab-${section}`);
      await expect(tab).toHaveAttribute("aria-current", "true");
      await expect(pane).toBeVisible();
      await expect.poll(() => page.evaluate(() => location.hash)).toBe(section === "general" ? "#/console/settings" : `#/console/settings/${section}`);

      // A (or Right) enters the pane at its first row.
      await pad.tap(index % 2 === 0 ? "a" : "right");
      await settle(page);
      const rows = await pane.locator("[data-cx-focus]").evaluateAll((nodes) => nodes.length);
      expect(rows, `${section} has rows`).toBeGreaterThan(0);
      expect(await page.evaluate((id) => Boolean(document.activeElement?.closest(`[data-testid="settings-pane-${id}"]`)), section)).toBe(true);
      expect((await legendMap(page)).b).toBe("Sections");

      // Down visits every row, and every row is fully on screen when it has the ring.
      const walked = await walkDownAll(page, pad, rows + 3);
      expect(walked.ids.length, `${section}: every row is reachable with Down (visited ${walked.ids.join(", ")})`).toBe(rows);
      expect(walked.offScreen, `${section}: rows left off screen`).toEqual([]);

      // B: back on the section's entry in the list.
      await pad.tap("b");
      await settle(page);
      expect((await ring(page)).testId).toBe(`settings-tab-${section}`);
    }

    // The list ends on an edge; B from the list is Home.
    await step(page, pad, "down");
    expect((await ring(page)).testId).toBe("settings-tab-system");
    await pad.tap("b");
    await expectSurface(page, "home");
    errors.assertClean();
  });

  test("settings › display: scale, safe area and motion apply at once and survive a reload", async ({ page }) => {
    const errors = watchConsole(page);
    const pad = await bootConsole(page, "/settings/display");
    await expectSurface(page, "settings");
    const cssVar = (name: string) => page.evaluate((key) => getComputedStyle(document.querySelector(".cx-root") as Element).getPropertyValue(key).trim(), name);
    const stored = () => page.evaluate(() => JSON.parse(window.localStorage.getItem("ludex.console.display") ?? "{}") as Record<string, unknown>);

    await pad.tap("right");
    await settle(page);
    const scale = page.getByTestId("settings-ui-scale");
    expect((await ring(page)).testId).toBe("settings-ui-scale");
    await expect(scale).toHaveAttribute("role", "slider");
    await expectLegend(page, { start: "Menu", y: "Search", dpad: "Adjust", b: "Sections" });

    // Left and Right adjust in place; the ring does not leave the row.
    expect(Number(await cssVar("--cx-scale"))).toBe(1);
    await step(page, pad, "right");
    await expect(scale).toHaveAttribute("aria-valuetext", "110%");
    expect(Number(await cssVar("--cx-scale"))).toBe(1.1);
    await step(page, pad, "right");
    await expect(scale).toHaveAttribute("aria-valuetext", "110%");
    await step(page, pad, "left", 2);
    await expect(scale).toHaveAttribute("aria-valuetext", "90%");
    expect(Number(await cssVar("--cx-scale"))).toBe(0.9);
    expect((await ring(page)).testId).toBe("settings-ui-scale");
    expect((await ring(page)).onScreen).toBe(true);
    // A steps forward.
    await pad.tap("a");
    await expect(scale).toHaveAttribute("aria-valuetext", "100%");

    // Safe area: the corner guides show while the row is adjusted.
    await step(page, pad, "down");
    const safe = page.getByTestId("settings-safe-area");
    expect((await ring(page)).testId).toBe("settings-safe-area");
    expect(Number(await cssVar("--cx-safe"))).toBe(5);
    await step(page, pad, "right");
    expect(Number(await cssVar("--cx-safe"))).toBe(7);
    await expect(page.getByTestId("settings-safe-guides")).toBeVisible();
    expect((await ring(page)).onScreen).toBe(true);
    await expect(safe).toHaveAttribute("aria-valuetext", /7/);

    // Motion: a short list in a dialog, the current choice under the ring.
    await walkTo(page, pad, page.getByTestId("settings-motion"));
    expect((await legendMap(page)).a).toBe("Change");
    await pad.tap("a");
    await expect(overlay(page)).toBeVisible();
    await waitForRing(page);
    await expectLegend(page, { b: "Back", a: "Select" });
    expect((await ring(page)).label).toMatch(/^Full/);
    await step(page, pad, "down");
    const picked = (await ring(page)).label;
    await pad.tap("a");
    await expect(page.locator(".cx-overlay")).toHaveCount(0);
    await waitForRing(page);
    expect((await ring(page)).testId).toBe("settings-motion");
    await expect(page.getByTestId("settings-motion")).toContainText(picked.split(/(?=[A-Z])/)[0].trim());
    expect(await page.evaluate(() => window.localStorage.getItem("ludex.motion"))).not.toBe("full");

    // Survives a reload.
    await step(page, pad, "up", 3);
    await step(page, pad, "right");
    expect(await stored()).toMatchObject({ uiScale: "large" });
    await page.reload();
    await expectSurface(page, "settings");
    expect(Number(await cssVar("--cx-scale"))).toBe(1.1);
    expect(Number(await cssVar("--cx-safe"))).toBe(7);
    await expect(page.getByTestId("settings-ui-scale")).toHaveAttribute("aria-valuetext", "110%");

    errors.assertClean();
  });

  test("settings › controllers and audio: the button test lights what is pressed; switches flip with A", async ({ page }) => {
    const errors = watchConsole(page);
    const pad = await bootConsole(page, "/settings/controllers");
    await expectSurface(page, "settings");
    await pad.tap("right");
    await settle(page);
    await expect(page.getByTestId("settings-pane-controllers")).toContainText("In use");

    // The button test: a held button lights its key, released it goes dark; B closes.
    await walkTo(page, pad, page.getByTestId("settings-pad-test"));
    await pad.tap("a");
    const sheet = page.getByTestId("pad-test");
    await expect(sheet).toBeVisible();
    await expectLegend(page, { b: "Close" });
    for (const button of ["lb", "rt"] as const) {
      const key = sheet.locator(`.cx-padtest-key[data-key="${button}"]`);
      await expect(key).not.toHaveAttribute("data-on", "true");
      await pad.press(button);
      await expect(key).toHaveAttribute("data-on", "true");
      await pad.release(button);
      await expect(key).not.toHaveAttribute("data-on", "true");
    }
    // Nothing behind the test reacts to the buttons being tried.
    await expectSurface(page, "settings");
    await pad.tap("b");
    await expect(sheet).toHaveCount(0);
    await waitForRing(page);
    expect((await ring(page)).testId).toBe("settings-pad-test");

    // A switch flips with A and keeps the ring.
    await walkTo(page, pad, page.getByTestId("settings-vibration"));
    const vibration = page.getByTestId("settings-vibration");
    const before = await vibration.getAttribute("aria-checked");
    await pad.tap("a");
    await expect(vibration).toHaveAttribute("aria-checked", before === "true" ? "false" : "true");
    await pad.tap("a");
    await expect(vibration).toHaveAttribute("aria-checked", before ?? "true");
    expect((await ring(page)).testId).toBe("settings-vibration");

    // Audio: the interface volume is a stepper; the system output belongs to the desktop.
    await pad.tap("b");
    await settle(page);
    await step(page, pad, "up");
    expect((await ring(page)).testId).toBe("settings-tab-audio");
    await pad.tap("right");
    await settle(page);
    await walkTo(page, pad, page.getByTestId("settings-ui-volume"));
    const volume = page.getByTestId("settings-ui-volume");
    const startVolume = await volume.getAttribute("aria-valuetext");
    await step(page, pad, "left");
    await expect(volume).not.toHaveAttribute("aria-valuetext", startVolume ?? "");
    await step(page, pad, "right");
    await expect(volume).toHaveAttribute("aria-valuetext", startVolume ?? "");
    // A row this device cannot change says why instead of doing nothing.
    await walkTo(page, pad, page.getByTestId("settings-audio-device"));
    expect((await ring(page)).disabled).toBe(true);
    expect((await legendMap(page)).a).toBe("Why?");
    await pad.tap("a");
    await expect(toast(page, "desktop app")).toBeVisible();

    errors.assertClean();
  });

  test("settings › home: hiding a row removes it from Home; Reset brings it back", async ({ page }) => {
    const errors = watchConsole(page);
    const pad = await bootConsole(page, "/settings/home");
    await expectSurface(page, "settings");
    const rails = () => page.locator(".cx-screen-host[data-cx-host='home'] [data-testid^='home-rail-']").evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-testid")));

    await pad.tap("right");
    await settle(page);
    const row = page.getByTestId("settings-home-rail-favourites");
    await walkTo(page, pad, row);
    await expect(row).toHaveAttribute("aria-checked", "true");
    await expect(page.getByTestId("settings-home-reset")).toHaveAttribute("aria-disabled", "true");
    await pad.tap("a");
    await expect(row).toHaveAttribute("aria-checked", "false");

    // Home, four tabs to the left, shows one row less.
    await step(page, pad, "lb", 4);
    await expectSurface(page, "home");
    expect(await rails()).toEqual(["home-rail-library"]);

    // Back in Settings the section and the row are where they were left.
    await step(page, pad, "rb", 4);
    await expectSurface(page, "settings");
    expect((await ring(page)).testId).toBe("settings-home-rail-favourites");

    // Reset asks first (on Cancel), then restores every row.
    await walkTo(page, pad, page.getByTestId("settings-home-reset"));
    await pad.tap("a");
    await expect(page.getByTestId("confirm-cancel")).toBeFocused();
    await walkTo(page, pad, page.getByTestId("confirm-accept"), { order: "horizontal" });
    await pad.tap("a");
    await expect(row).toHaveAttribute("aria-checked", "true");
    await waitForRing(page);
    await step(page, pad, "lb", 4);
    await expectSurface(page, "home");
    expect(await rails()).toEqual(["home-rail-favourites", "home-rail-library"]);
    errors.assertClean();
  });

  test("settings › general and system: the language changes live; sign-out asks; Power opens the menu", async ({ page }) => {
    const errors = watchConsole(page);
    const pad = await bootConsole(page, "/settings");
    await expectSurface(page, "settings");
    await pad.tap("right");
    await settle(page);

    // Language: a list, applied at once, and put back.
    const language = page.getByTestId("settings-language");
    expect((await ring(page)).testId).toBe("settings-language");
    await expect(language).toContainText("English");
    await pad.tap("a");
    await expect(overlay(page)).toBeVisible();
    await waitForRing(page);
    await walkTo(page, pad, overlay(page).locator("[data-cx-focus]").filter({ hasText: "Français" }));
    await pad.tap("a");
    await expect(page.locator(".cx-overlay")).toHaveCount(0);
    await expect(language).toContainText("Français");
    await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe("fr");
    await waitForRing(page);
    expect((await ring(page)).testId).toBe("settings-language");
    await pad.tap("a");
    await expect(overlay(page)).toBeVisible();
    await waitForRing(page);
    await walkTo(page, pad, overlay(page).locator("[data-cx-focus]").filter({ hasText: "English" }));
    await pad.tap("a");
    await expect(language).toContainText("English");
    await expect.poll(() => page.evaluate(() => document.documentElement.lang)).toBe("en");
    await expect.poll(async () => (await legendMap(page)).b).toBe("Sections");

    // System: who and where, then the ways out.
    await pad.tap("b");
    await settle(page);
    await walkTo(page, pad, page.getByTestId("settings-tab-system"));
    await pad.tap("a");
    await settle(page);
    await expect(page.getByTestId("settings-version")).toContainText(/\d+\.\d+/);
    await expect(page.getByTestId("settings-server")).toContainText(new URL(process.env.LUDEX_E2E_BASE_URL ?? "http://x").host);
    await expect(page.getByTestId("settings-pane-system")).toContainText("admin");

    // Sign out: a confirmation that opens on Cancel; a reflex A signs nobody out.
    await walkTo(page, pad, page.getByTestId("settings-sign-out"));
    await pad.tap("a");
    await expect(page.getByTestId("confirm-cancel")).toBeFocused();
    await pad.tap("a");
    await expect(page.getByTestId("confirm-cancel")).toHaveCount(0);
    await expectSurface(page, "settings");
    expect((await ring(page)).testId).toBe("settings-sign-out");

    // Power: the same menu Start opens.
    await walkTo(page, pad, page.getByTestId("settings-power"));
    await pad.tap("a");
    await expect(page.getByTestId("power-menu")).toBeVisible();
    await pad.tap("b");
    await expect(page.getByTestId("power-menu")).toHaveCount(0);
    await waitForRing(page);
    expect(await ringId(page)).toBe("settings-power");

    // Exit Console mode asks, then hands over to the desktop interface.
    await walkTo(page, pad, page.getByTestId("settings-exit"));
    await pad.tap("a");
    await expect(page.getByTestId("confirm-cancel")).toBeFocused();
    await walkTo(page, pad, page.getByTestId("confirm-accept"), { order: "horizontal" });
    await pad.tap("a");
    await expect(page.locator(".cx-root")).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => location.hash)).not.toMatch(/^#\/console/);
    errors.assertClean();
  });

  test("settings on a device: the rows a browser locks are live", async ({ page, request }) => {
    const errors = watchConsole(page);
    const { bridge } = await desktopWithQueue(page, request);
    const pad = await bootConsole(page, "/settings/downloads");
    await expectSurface(page, "settings");
    await pad.tap("right");
    await settle(page);

    const limit = page.getByTestId("settings-speed-limit");
    expect((await ring(page)).testId).toBe("settings-speed-limit");
    await expect(limit).not.toHaveAttribute("aria-disabled", "true");
    expect((await legendMap(page)).a).not.toBe("Why?");
    const saves = await bridge.callCount("save_settings");
    await pad.tap("a");
    await expect.poll(() => bridge.callCount("save_settings")).toBeGreaterThan(saves);

    // System: the update check belongs to the desktop app and is offered here.
    await pad.tap("b");
    await settle(page);
    await step(page, pad, "down");
    await pad.tap("a");
    await settle(page);
    await expect(page.getByTestId("settings-update-check")).not.toHaveAttribute("aria-disabled", "true");
    errors.assertClean();
  });
});

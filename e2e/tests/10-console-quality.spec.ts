import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import type { FakePad, PadButton } from "../pad";
import { installNativeBridge } from "../native";
import {
  FAVOURITES,
  SHELF,
  VIEWPORTS,
  bootConsole,
  expectContract,
  expectRing,
  expectSurface,
  seedConsoleLibrary,
  settle,
  shelfGames,
  waitForRing,
  walkTo,
} from "./console-helpers";

/**
 * The ten-foot contract, on every screen, at 720p and 1080p.
 *
 * `expectContract` measures the whole page (see console-helpers.ts): no text
 * under 20 console units, the ring drawn and inside the safe band, no native
 * scrolling, no backdrop blur, motion on transform and opacity only, no form
 * controls, nothing `aria-modal`. `expectRing` is the cheap half, run after
 * every single move: the ring is drawn, on screen, in the band, and nothing
 * scrolled natively to get it there.
 *
 * The tours below visit a screen, check the contract, then move the ring
 * through it and check after each step. A failure names the screen and the
 * element.
 */

const auth = () => ({ Authorization: `Bearer ${process.env.LUDEX_E2E_TOKEN ?? ""}` });
const SHELF_NAME = "Quality shelf";

/** Presses in order; after each one the ring must be drawn, on screen and in the band. */
async function tour(page: Page, pad: FakePad, where: string, inputs: readonly PadButton[]): Promise<void> {
  for (const [index, input] of inputs.entries()) {
    await pad.tap(input);
    await expectRing(page, `${where}, after ${inputs.slice(0, index + 1).join(" ")}`);
  }
}

/** Down until the ring stops, checking every stop. */
async function tourDown(page: Page, pad: FakePad, where: string, limit = 30): Promise<number> {
  let previous = "";
  for (let index = 0; index < limit; index += 1) {
    const here = await page.evaluate(() => {
      const active = document.activeElement;
      return `${active?.getAttribute("data-testid") ?? ""}|${(active?.textContent ?? "").slice(0, 40)}|${Math.round(active?.getBoundingClientRect().top ?? 0)}`;
    });
    if (here === previous) return index;
    previous = here;
    await pad.tap("down");
    await expectRing(page, `${where}, Down × ${index + 1}`);
  }
  return limit;
}

async function ensureShelf(request: APIRequestContext): Promise<void> {
  const list = await request.get("/api/collections", { headers: auth() });
  const shelves = (await list.json()) as Array<{ id: number; name: string }>;
  if (shelves.some((shelf) => shelf.name === SHELF_NAME)) return;
  const created = await request.post("/api/collections", { headers: auth(), data: { name: SHELF_NAME, kind: "manual" } });
  expect(created.ok(), await created.text()).toBe(true);
  const { id } = (await created.json()) as { id: number };
  const games = await shelfGames(request, SHELF.prefix);
  const added = await request.post(`/api/collections/${id}/games`, { headers: auth(), data: { gameIds: games.slice(0, 9).map((game) => game.id) } });
  expect(added.ok(), await added.text()).toBe(true);
}

async function dropShelf(request: APIRequestContext): Promise<void> {
  const list = await request.get("/api/collections", { headers: auth() });
  if (!list.ok()) return;
  for (const shelf of (await list.json()) as Array<{ id: number; name: string }>) {
    if (shelf.name === SHELF_NAME) await request.delete(`/api/collections/${shelf.id}`, { headers: auth() });
  }
}

test.describe("console ten-foot contract", () => {
  test.beforeAll(async ({ request }) => {
    await seedConsoleLibrary();
    await ensureShelf(request);
  });
  test.afterAll(async ({ request }) => {
    await dropShelf(request);
  });

  for (const viewport of VIEWPORTS) {
    const size = `${viewport.width}×${viewport.height}`;

    test.describe(size, () => {
      test.use({ viewport });

      test("home, library, search, collections and the game page", async ({ page }) => {
        test.setTimeout(180_000);
        const pad = await bootConsole(page);
        await expectSurface(page, "home");

        await expectContract(page, `${size} home`);
        await tour(page, pad, `${size} home`, ["right", "right", "right", "down", "right", "right", "up", "up", "right", "down", "down", "left"]);
        await expectContract(page, `${size} home, second rail`);

        // Library: the grid from top to bottom, then the tools above it.
        await pad.tap("rb");
        await expectSurface(page, "library");
        await expectContract(page, `${size} library`);
        await tour(page, pad, `${size} library grid`, ["right", "right", "down", "down", "down", "rt", "left", "lt", "up", "up", "up", "up", "right", "right", "up", "right"]);
        await expectContract(page, `${size} library tools`);
        await pad.tap("x");
        await expect(page.getByTestId("library-filter-sheet")).toBeVisible();
        await expectContract(page, `${size} library filter sheet`);
        await tourDown(page, pad, `${size} library filter sheet`);
        await pad.tap("b");
        await expect(page.getByTestId("library-filter-sheet")).toHaveCount(0);
        await waitForRing(page);

        // Search: empty, typing, results.
        await pad.tap("y");
        await expectSurface(page, "search");
        await expectContract(page, `${size} search`);
        await tour(page, pad, `${size} search keys`, ["right", "down", "down", "down", "down", "down", "left", "up", "up"]);
        await walkTo(page, pad, page.locator("[data-search-key='s']"));
        await pad.tap("a");
        await expect(page.getByTestId("search-count")).toBeVisible();
        await expectContract(page, `${size} search with results`);
        await walkTo(page, pad, page.locator(".cx-screen-host:not([hidden]) .cx-search-results [data-game-id]").first(), { order: "horizontal" });
        await tour(page, pad, `${size} search results`, ["right", "down", "down", "down", "left", "up"]);
        await expectContract(page, `${size} search, ring in the results`);
        // The full keyboard, over the search field.
        await walkTo(page, pad, page.getByTestId("search-field"), { order: "horizontal" });
        await pad.tap("a");
        await expect(page.getByTestId("osk-field")).toBeVisible();
        await waitForRing(page);
        await expectContract(page, `${size} on-screen keyboard`);
        await tour(page, pad, `${size} on-screen keyboard`, ["right", "right", "down", "down", "down", "down", "left", "up", "rb", "right", "down", "lb", "up", "up", "up"]);
        await expectContract(page, `${size} on-screen keyboard, another page`);
        await pad.tap("b");
        await expect(page.getByTestId("osk-field")).toHaveCount(0);
        await waitForRing(page);
        await pad.tap("b");
        await expectSurface(page, "library");

        // Collections: the list, a shelf, its picker.
        await walkTo(page, pad, page.getByTestId("library-collections"));
        await pad.tap("a");
        await expectSurface(page, "collections");
        await expectContract(page, `${size} collections`);
        await tour(page, pad, `${size} collections`, ["up", "down", "down", "right", "left"]);
        await walkTo(page, pad, page.locator(".cx-screen-host:not([hidden]) [data-testid^='collection-']").filter({ hasText: SHELF_NAME }));
        await pad.tap("a");
        await expectSurface(page, "collection");
        await expectContract(page, `${size} collection`);
        await tour(page, pad, `${size} collection`, ["down", "right", "right", "down", "left", "up", "up", "right", "right"]);
        await walkTo(page, pad, page.getByTestId("collection-add-games"));
        await pad.tap("a");
        await expect(page.getByTestId("collection-add")).toBeVisible();
        await waitForRing(page);
        await expectContract(page, `${size} add-games picker`);
        await tour(page, pad, `${size} add-games picker`, ["a", "right", "a", "down", "down", "rt", "lt", "up"]);
        await expectContract(page, `${size} add-games picker, two ticked`);
        await pad.tap("b");
        await expect(page.getByTestId("collection-add")).toHaveCount(0);
        await waitForRing(page);

        // A game page, every section, top to bottom.
        await walkTo(page, pad, page.locator(".cx-screen-host:not([hidden]) [data-cx-grid] [data-game-id]").first());
        await pad.tap("a");
        await expectSurface(page, "game");
        await expectContract(page, `${size} game`);
        await tour(page, pad, `${size} game actions`, ["right", "right", "left"]);
        for (const section of ["overview", "saves", "options", "controller", "properties"]) {
          if (section !== "overview") await pad.tap("rb");
          else await walkTo(page, pad, page.getByTestId("game-tab-overview"));
          await expect(page.getByTestId(`game-tab-${section}`)).toHaveAttribute("aria-selected", "true");
          await expectContract(page, `${size} game › ${section}`);
          await tourDown(page, pad, `${size} game › ${section}`);
          await expectContract(page, `${size} game › ${section}, bottom`);
          await walkTo(page, pad, page.getByTestId(`game-tab-${section}`));
        }
        // A toast, while one is up.
        await pad.tap("x");
        await expect(page.getByTestId("console-toast").first()).toBeVisible();
        await expectContract(page, `${size} game, with a toast`);
        await pad.tap("x");
      });

      test("downloads, notifications, every settings section, the power menu and dialogs", async ({ page }) => {
        test.setTimeout(240_000);
        const pad = await bootConsole(page, "/downloads");
        await expectSurface(page, "downloads");
        await expectContract(page, `${size} downloads (browser)`);
        await pad.tap("rb");
        await expectSurface(page, "notifications");
        await expectContract(page, `${size} notifications`);
        await tour(page, pad, `${size} notifications`, ["down", "down", "up"]);

        await pad.tap("rb");
        await expectSurface(page, "settings");
        for (const section of ["general", "display", "audio", "controllers", "library", "home", "downloads", "system"]) {
          await walkTo(page, pad, page.getByTestId(`settings-tab-${section}`));
          await expect(page.getByTestId(`settings-pane-${section}`)).toBeVisible();
          await expectContract(page, `${size} settings › ${section}`);
          await pad.tap("a");
          await expectRing(page, `${size} settings › ${section}, first row`);
          await tourDown(page, pad, `${size} settings › ${section}`, 40);
          await expectContract(page, `${size} settings › ${section}, last row`);
          await pad.tap("b");
          await expectRing(page, `${size} settings › ${section}, back on the list`);
        }

        // A stepper while it changes, with the safe-area guides drawn.
        await walkTo(page, pad, page.getByTestId("settings-tab-display"));
        await pad.tap("a");
        await walkTo(page, pad, page.getByTestId("settings-safe-area"));
        await tour(page, pad, `${size} settings › safe area`, ["right", "right"]);
        await expectContract(page, `${size} settings › safe area at 9%`);
        await tour(page, pad, `${size} settings › safe area`, ["left", "left"]);
        // A choice dialog.
        await walkTo(page, pad, page.getByTestId("settings-motion"));
        await pad.tap("a");
        await expect(page.locator(".cx-overlay")).toHaveCount(1);
        await waitForRing(page);
        await expectContract(page, `${size} choice dialog`);
        await tourDown(page, pad, `${size} choice dialog`);
        await pad.tap("b");
        await expect(page.locator(".cx-overlay")).toHaveCount(0);
        await waitForRing(page);
        // The button test.
        await pad.tap("b");
        await walkTo(page, pad, page.getByTestId("settings-tab-controllers"));
        await pad.tap("a");
        await walkTo(page, pad, page.getByTestId("settings-pad-test"));
        await pad.tap("a");
        await expect(page.getByTestId("pad-test")).toBeVisible();
        await pad.press("x");
        await expectContract(page, `${size} button test`);
        await pad.release("x");
        await pad.tap("b");
        await expect(page.getByTestId("pad-test")).toHaveCount(0);
        await waitForRing(page);

        // The power menu, a disabled row's toast, a confirmation.
        await pad.tap("start");
        await expect(page.getByTestId("power-menu")).toBeVisible();
        await waitForRing(page);
        await expectContract(page, `${size} power menu`);
        await pad.tap("a");
        await expect(page.getByTestId("console-toast").first()).toBeVisible();
        await expectContract(page, `${size} power menu, with a toast`);
        await tourDown(page, pad, `${size} power menu`);
        await walkTo(page, pad, page.getByTestId("power-sign-out"));
        await pad.tap("a");
        await expect(page.getByTestId("confirm-cancel")).toBeFocused();
        await expectContract(page, `${size} confirmation`);
        await tour(page, pad, `${size} confirmation`, ["right", "left"]);
        await pad.tap("b");
        await expect(page.getByTestId("confirm-cancel")).toHaveCount(0);
        await pad.tap("b");
        await expect(page.getByTestId("power-menu")).toHaveCount(0);
      });

      test("on a device: installs on Home, the install sheet, the launch, a full queue", async ({ page, request }) => {
        test.setTimeout(150_000);
        const games = await shelfGames(request, FAVOURITES.prefix);
        await installNativeBridge(page, {
          serverUrl: process.env.LUDEX_E2E_BASE_URL ?? "",
          token: process.env.LUDEX_E2E_TOKEN ?? "",
          installed: games.slice(0, 2).map((game) => ({ gameId: game.id, title: game.title })),
          holdLaunch: true,
          jobs: [
            { jobId: "j-live", gameId: games[2].id, phase: "downloading", speedBps: 2_000_000 },
            { jobId: "j-q1", gameId: games[3].id, phase: "queued" },
            { jobId: "j-q2", gameId: games[4].id, phase: "queued" },
            { jobId: "j-pause", gameId: games[5].id, phase: "paused" },
            { jobId: "j-done", gameId: games[0].id, phase: "done" },
            { jobId: "j-err", gameId: games[6].id, phase: "error", lastError: "The server closed the connection." },
          ],
        });
        const pad = await bootConsole(page);
        await expectSurface(page, "home");
        await expectContract(page, `${size} home with installs`);
        await tour(page, pad, `${size} home with installs`, ["right", "down", "down", "right", "up"]);

        // Downloads: the hero, the queue, a row's options, history.
        await pad.tap("rb");
        await pad.tap("rb");
        await expectSurface(page, "downloads");
        await expectContract(page, `${size} downloads`);
        await tour(page, pad, `${size} downloads hero`, ["right", "right", "right", "left"]);
        await tourDown(page, pad, `${size} downloads`);
        await expectContract(page, `${size} downloads, bottom of history`);
        await walkTo(page, pad, page.getByTestId("downloads-row-j-q1"));
        await pad.tap("a");
        await expect(page.locator(".cx-overlay")).toHaveCount(1);
        await waitForRing(page);
        await expectContract(page, `${size} download options`);
        await tourDown(page, pad, `${size} download options`);
        await pad.tap("b");
        await expect(page.locator(".cx-overlay")).toHaveCount(0);
        await waitForRing(page);

        // Notifications with this device's activity under them.
        await pad.tap("rb");
        await expectSurface(page, "notifications");
        await expectContract(page, `${size} notifications with activity`);
        await tourDown(page, pad, `${size} notifications with activity`);

        // A game that is not installed: the install sheet.
        await page.goto(`/#/console/game/${games[7].id}`);
        await page.reload();
        await expectSurface(page, "game");
        await expectContract(page, `${size} game, not installed`);
        await pad.tap("a");
        await expect(page.getByTestId("game-install-sheet")).toBeVisible();
        await waitForRing(page);
        await expectContract(page, `${size} install sheet`);
        await tour(page, pad, `${size} install sheet`, ["up", "up", "up", "down", "down", "down", "right", "left"]);
        await pad.tap("b");
        await expect(page.getByTestId("game-install-sheet")).toHaveCount(0);

        // An installed game: its properties, then the launch plate.
        await page.goto(`/#/console/game/${games[0].id}`);
        await page.reload();
        await expectSurface(page, "game");
        await expectContract(page, `${size} game, installed`);
        for (let index = 0; index < 4; index += 1) await pad.tap("rb");
        await expect(page.getByTestId("game-tab-properties")).toHaveAttribute("aria-selected", "true");
        await tourDown(page, pad, `${size} game › properties, installed`);
        await expectContract(page, `${size} game › properties, installed`);
        await walkTo(page, pad, page.getByTestId("game-primary"));
        await pad.tap("a");
        await expect(page.getByTestId("launch-plate")).toHaveAttribute("data-status", "launching");
        await settle(page);
        // The plate has nothing to focus while the launch is in flight.
        await expectContract(page, `${size} launch plate`, { noRing: true });
      });

      test("first launch: the scale and safe-area steps", async ({ page }) => {
        const pad = await bootConsole(page, "", { firstRun: true, ready: "none" });
        await expect(page.getByTestId("gate-first-run")).toBeVisible();
        await waitForRing(page);
        await expectContract(page, `${size} first launch, scale`);
        await tour(page, pad, `${size} first launch, scale`, ["right", "left", "left", "right"]);
        await pad.tap("a");
        await expectContract(page, `${size} first launch, safe area`);
        await tour(page, pad, `${size} first launch, safe area`, ["right", "right"]);
        await expectContract(page, `${size} first launch, safe area at 9%`);
      });

      test("before the shell: pairing, the account form and its keyboard, the gates", async ({ page, context }) => {
        test.setTimeout(120_000);
        const pad = await bootConsole(page, "", { signedOut: true, ready: "none" });
        await expect(page.getByTestId("gate-pairing")).toBeVisible();
        await expect(page.getByTestId("pairing-code")).toHaveText(/^[A-Z0-9]{6}$/);
        await waitForRing(page);
        await expectContract(page, `${size} pairing gate`);

        await pad.tap("a");
        await expect(page.getByTestId("gate-account")).toBeVisible();
        await waitForRing(page);
        await expectContract(page, `${size} account gate`);
        await tour(page, pad, `${size} account gate`, ["down", "down", "down", "up", "up", "up"]);
        await pad.tap("a");
        await expect(page.getByTestId("osk-field")).toBeVisible();
        await waitForRing(page);
        await expectContract(page, `${size} keyboard on the account gate`);
        await tour(page, pad, `${size} keyboard on the account gate`, ["a", "right", "a", "down", "a", "lb", "down", "down", "left"]);
        await pad.tap("b");
        await expect(page.getByTestId("osk-field")).toHaveCount(0);
        await waitForRing(page);
        // An error line, after an empty submit.
        await walkTo(page, pad, page.getByTestId("gate-sign-in"));
        await pad.tap("a");
        await expect(page.getByRole("alert").first()).toBeVisible();
        await expectContract(page, `${size} account gate, with an error`);

        // The server is away, then not set up, then this device is offline.
        const gate = page.locator(".cx-root");
        await page.route("**/api/setup/status", (route) => route.abort("connectionrefused"));
        await page.reload();
        await expect(gate).toHaveAttribute("data-cx-gate", "no-server");
        await waitForRing(page);
        await expectContract(page, `${size} no-server gate`);
        await page.unroute("**/api/setup/status");
        await page.route("**/api/setup/status", (route) =>
          route.fulfill({ json: { needsSetup: true, serverName: "Ludex E2E", version: "0.0.0" } }),
        );
        await page.reload();
        await expect(gate).toHaveAttribute("data-cx-gate", "setup");
        await waitForRing(page);
        await expectContract(page, `${size} setup-pending gate`);
        await page.unroute("**/api/setup/status");
        await context.setOffline(true);
        await pad.tap("a");
        await expect(gate).toHaveAttribute("data-cx-gate", /offline|no-server/);
        await waitForRing(page);
        await expectContract(page, `${size} offline gate`);
        await context.setOffline(false);
      });
    });
  }

  for (const display of [
    { uiScale: "compact", underscan: "max" },
    { uiScale: "large", underscan: "max" },
  ] as const) {
    test(`1280×720 at the ${display.uiScale} scale and the widest safe area`, async ({ page }) => {
      test.setTimeout(120_000);
      await page.setViewportSize({ width: 1280, height: 720 });
      const where = `720p ${display.uiScale}/${display.underscan}`;
      await page.addInitScript((value) => window.localStorage.setItem("ludex.console.display", JSON.stringify(value)), display);
      const pad = await bootConsole(page);
      await expectSurface(page, "home");
      expect(await page.evaluate(() => getComputedStyle(document.querySelector(".cx-root") as Element).getPropertyValue("--cx-safe").trim())).toBe("9");
      await expectContract(page, `${where} home`);
      await tour(page, pad, `${where} home`, ["right", "right", "down", "right", "up"]);
      await pad.tap("rb");
      await expectSurface(page, "library");
      await expectContract(page, `${where} library`);
      await tour(page, pad, `${where} library`, ["right", "down", "down", "down", "up", "up", "up", "up"]);
      await pad.tap("y");
      await expectSurface(page, "search");
      await expectContract(page, `${where} search`);
      await tour(page, pad, `${where} search`, ["down", "down", "down", "down", "down", "right"]);
      await pad.tap("b");
      await expectSurface(page, "library");
      await pad.tap("rb");
      await pad.tap("rb");
      await pad.tap("rb");
      await expectSurface(page, "settings");
      await expectContract(page, `${where} settings`);
      await pad.tap("a");
      await tourDown(page, pad, `${where} settings › general`, 40);
      await pad.tap("start");
      await expect(page.getByTestId("power-menu")).toBeVisible();
      await waitForRing(page);
      await expectContract(page, `${where} power menu`);
      await tourDown(page, pad, `${where} power menu`);
    });
  }
});

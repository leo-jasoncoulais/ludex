import { expect, test, type Page } from "@playwright/test";

import {
  activeHost,
  bootConsole,
  consoleUrl,
  expectLegend,
  expectRing,
  expectSurface,
  hasSession,
  holdsRing,
  isConsoleHash,
  legendMap,
  navigationLog,
  recordNavigation,
  ring,
  ringHandle,
  ringId,
  seedConsoleLibrary,
  settle,
  shelfGameIds,
  step,
  trackOffsets,
  waitForRing,
} from "./console-helpers";
import { watchConsole } from "./helpers";

/**
 * The Console shell: routing, tabs, the screen stack, the power menu, dialogs,
 * the legend and the two input paths.
 *
 * Everything is driven with the fake gamepad through the application's own
 * polling loop (or the keyboard mirror where the test says so). No click.
 * The browser build cannot install or launch, so Home shows the library rails
 * (Favourites, Ready to install) and A on a tile opens its page; the native
 * half of Home is covered in `08-console-home-library`.
 */

const TABS = ["home", "library", "downloads", "notifications", "settings"] as const;

function tabHash(tab: (typeof TABS)[number]): string {
  return tab === "home" ? "#/console" : `#/console/${tab}`;
}

async function hash(page: Page): Promise<string> {
  return page.evaluate(() => window.location.hash);
}

async function currentTab(page: Page): Promise<string | null> {
  return activeHost(page).locator(".cx-tab[aria-current='page']").getAttribute("data-tab");
}

test.beforeAll(async () => {
  await seedConsoleLibrary();
});

test.describe("console shell", () => {
  test("boots to Home with the ring on the first tile and the hero naming it", async ({ page }) => {
    const errors = watchConsole(page);
    await bootConsole(page);

    await expectSurface(page, "home");
    await expect(page).toHaveTitle(/console/i);
    // The desktop chrome never mounts inside the Console.
    await expect(page.getByLabel("Sidebar")).toHaveCount(0);

    const focused = await ring(page);
    expect(focused.gameId, "the ring opens on a game tile").not.toBeNull();
    expect(focused.within).toMatch(/^home-rail-/);
    await expect(page.getByTestId("home-hero-title")).toHaveText(focused.label);
    await expectRing(page, "home on boot");

    // No Back on Home: there is nowhere to go back to.
    await expectLegend(page, { start: "Menu", y: "Search", a: "Details" });
    expect(await hash(page)).toBe("#/console");

    errors.assertClean();
  });

  test("RB and LB step through the five tabs and stop at both ends", async ({ page }) => {
    const errors = watchConsole(page);
    const pad = await bootConsole(page);

    for (const tab of TABS.slice(1)) {
      await pad.tap("rb");
      await expectSurface(page, tab);
      expect(await currentTab(page)).toBe(tab);
      expect(await hash(page)).toBe(tabHash(tab));
    }
    // The ends do not wrap.
    await pad.tap("rb");
    await settle(page);
    await expectSurface(page, "settings");

    for (const tab of [...TABS].reverse().slice(1)) {
      await pad.tap("lb");
      await expectSurface(page, tab);
      expect(await currentTab(page)).toBe(tab);
      expect(await hash(page)).toBe(tabHash(tab));
    }
    await pad.tap("lb");
    await settle(page);
    await expectSurface(page, "home");

    errors.assertClean();
  });

  test("the top bar is reachable with Up, A opens the focused tab, B returns Home", async ({ page }) => {
    const errors = watchConsole(page);
    const pad = await bootConsole(page);

    const tile = await ringHandle(page);
    await step(page, pad, "up");
    // The bar is a group: it is entered on the current tab.
    expect(await ringId(page)).toBe("tab:home");
    await expectRing(page, "top bar");

    await step(page, pad, "right");
    expect(await ringId(page)).toBe("tab:library");
    // Moving along the bar does not navigate: A does.
    await expectSurface(page, "home");
    await pad.tap("a");
    await expectSurface(page, "library");
    expect(await hash(page)).toBe("#/console/library");

    // B on a tab root goes Home, and Home still has the ring where it was.
    await backToRoot(page, pad, "library");
    await pad.tap("b");
    await expectSurface(page, "home");
    await step(page, pad, "down");
    expect(await holdsRing(page, tile), "the rail gives the ring back to its tile").toBe(true);

    errors.assertClean();
  });

  test("every in-Console navigation replaces the URL and stays under #/console", async ({ page }) => {
    const errors = watchConsole(page);
    await recordNavigation(page);
    const pad = await bootConsole(page);

    await pad.tap("a"); // a tile: its page
    await expectSurface(page, "game");
    await pad.tap("b");
    await expectSurface(page, "home");
    await pad.tap("y"); // search
    await expectSurface(page, "search");
    await pad.tap("b");
    await expectSurface(page, "home");
    for (const tab of TABS.slice(1)) {
      await pad.tap("rb");
      await expectSurface(page, tab);
    }
    await pad.tap("start");
    await expect(page.getByTestId("power-menu")).toBeVisible();
    await pad.tap("b");
    await expect(page.getByTestId("power-menu")).toHaveCount(0);
    for (let index = 0; index < TABS.length - 1; index += 1) await pad.tap("lb");
    await expectSurface(page, "home");

    const { log, lengths } = await navigationLog(page);
    expect(log.length, "the tour navigated").toBeGreaterThan(8);
    expect(log.filter((entry) => !isConsoleHash(entry)), `hashes seen: ${log.join(" ")}`).toEqual([]);
    expect(new Set(lengths).size, `history lengths seen: ${lengths.join(",")}`).toBe(1);

    errors.assertClean();
  });

  test("deep links: a game page opens over Home and B lands on Home", async ({ page, request }) => {
    const errors = watchConsole(page);
    const [gameId] = await shelfGameIds(request);
    const pad = await bootConsole(page, `/game/${gameId}`);

    await expectSurface(page, "game");
    expect(await hash(page)).toBe(`#/console/game/${gameId}`);
    await pad.tap("b");
    await expectSurface(page, "home");
    expect(await hash(page)).toBe("#/console");

    errors.assertClean();
  });

  test("deep links: a settings section, the power menu and the legacy route", async ({ page }) => {
    const errors = watchConsole(page);
    const pad = await bootConsole(page, "/settings/display");

    await expectSurface(page, "settings");
    expect(await hash(page)).toBe("#/console/settings/display");
    expect(await currentTab(page)).toBe("settings");

    // `/console/power` is the menu over Home, and the URL settles on Home.
    await page.goto(consoleUrl("/power"));
    await expect(page.getByTestId("power-menu")).toBeVisible();
    await expect.poll(() => hash(page)).toBe("#/console");
    await expect(page.locator(".cx-root")).toHaveAttribute("data-cx-surface", "home");
    await waitForRing(page);
    expect((await ring(page)).testId).toMatch(/^power-/);
    await pad.tap("b");
    await expect(page.getByTestId("power-menu")).toHaveCount(0);
    await expectSurface(page, "home");

    // One release of compatibility for the old route.
    await page.goto("/#/bigpicture");
    await expect.poll(() => hash(page)).toBe("#/console");
    await expectSurface(page, "home");

    // An unknown path under the tree is Home, not a dead screen.
    await page.goto(consoleUrl("/no-such-surface"));
    await expectSurface(page, "home");

    errors.assertClean();
  });

  test("B returns exactly where you were: the Nth tile of a Home rail", async ({ page }) => {
    const errors = watchConsole(page);
    const pad = await bootConsole(page);

    // Second rail, far enough along it that the rail itself has scrolled.
    await step(page, pad, "down");
    await step(page, pad, "right", 7);
    const before = await ring(page);
    expect(before.within).toBe("home-rail-library");
    const node = await ringHandle(page);
    const offsets = await trackOffsets(page);
    expect(offsets.some((offset) => offset > 0), `tracks moved: ${offsets.join(",")}`).toBe(true);
    const hero = await page.getByTestId("home-hero-title").textContent();
    expect(hero).toBe(before.label);

    await pad.tap("a");
    await expectSurface(page, "game");
    // Move around on the page: it must not disturb the screen underneath.
    await step(page, pad, "down", 2);
    await step(page, pad, "right");

    await pad.tap("b");
    await expectSurface(page, "home");
    expect(await holdsRing(page, node), "the very same tile has the ring again").toBe(true);
    expect((await ring(page)).id).toBe(before.id);
    expect(await trackOffsets(page)).toEqual(offsets);
    await expect(page.getByTestId("home-hero-title")).toHaveText(hero ?? "");
    await expectRing(page, "home after B");

    // The stack is really a stack: the same holds through Search on top.
    await pad.tap("y");
    await expectSurface(page, "search");
    await pad.tap("b");
    await expectSurface(page, "home");
    expect(await holdsRing(page, node)).toBe(true);
    expect(await trackOffsets(page)).toEqual(offsets);

    errors.assertClean();
  });

  test("B returns exactly where you were: a tile deep in the Library grid", async ({ page }) => {
    const errors = watchConsole(page);
    const pad = await bootConsole(page, "/library");
    await expectSurface(page, "library");
    await expect(activeHost(page).locator("[data-cx-grid] [data-game-id]").first()).toBeVisible();
    await waitForRing(page);

    // Into the grid, three rows down and two tiles along: the wall has scrolled.
    await walkIntoGrid(page, pad);
    await step(page, pad, "down", 3);
    await step(page, pad, "right", 2);
    const before = await ring(page);
    expect(before.gameId).not.toBeNull();
    const node = await ringHandle(page);
    const offsets = await trackOffsets(page);
    expect(offsets.some((offset) => offset > 0), `tracks moved: ${offsets.join(",")}`).toBe(true);

    await pad.tap("a");
    await expectSurface(page, "game");
    expect(await hash(page)).toBe(`#/console/game/${before.gameId}`);
    await step(page, pad, "down");

    await pad.tap("b");
    await expectSurface(page, "library");
    expect(await holdsRing(page, node), "the very same tile has the ring again").toBe(true);
    expect((await ring(page)).gameId).toBe(before.gameId);
    expect(await trackOffsets(page)).toEqual(offsets);
    await expectRing(page, "library after B");

    // Leaving the tab and coming back keeps it too: tabs stay mounted.
    await pad.tap("rb");
    await expectSurface(page, "downloads");
    await pad.tap("lb");
    await expectSurface(page, "library");
    expect(await holdsRing(page, node)).toBe(true);
    expect(await trackOffsets(page)).toEqual(offsets);

    errors.assertClean();
  });

  test("Start opens the power menu anywhere; B closes it and the ring returns", async ({ page }) => {
    const errors = watchConsole(page);
    const pad = await bootConsole(page);

    await step(page, pad, "down");
    await step(page, pad, "right", 2);
    const node = await ringHandle(page);
    const offsets = await trackOffsets(page);

    await pad.tap("start");
    const menu = page.getByTestId("power-menu");
    await expect(menu).toBeVisible();
    await waitForRing(page);
    // The browser has no session to end: the first row is always something safe.
    const rows = await menu.locator("[data-cx-focus]").evaluateAll((items) => items.map((item) => item.getAttribute("data-testid")));
    expect(rows).toEqual(["power-sleep", "power-restart", "power-quit", "power-sign-out", "power-exit"]);
    expect((await ring(page)).testId).toBe(rows[0]);
    await expectLegend(page, { b: "Back", a: "Select" });
    await expectRing(page, "power menu");
    // The screen underneath is out of reach while the menu is up.
    await expect(page.locator(".cx-stage")).toHaveAttribute("inert", "");

    // One press, one row: a second input owner would move two, a dead one none.
    await pad.tap("down");
    await settle(page);
    expect((await ring(page)).testId).toBe(rows[1]);

    await pad.tap("b");
    await expect(menu).toHaveCount(0);
    await waitForRing(page);
    expect(await holdsRing(page, node), "the ring is back on the tile that had it").toBe(true);
    expect(await trackOffsets(page)).toEqual(offsets);

    // Start works on a pushed screen and on another tab as well.
    await pad.tap("a");
    await expectSurface(page, "game");
    await pad.tap("start");
    await expect(menu).toBeVisible();
    await pad.tap("b");
    await expect(menu).toHaveCount(0);
    await expectSurface(page, "game");

    errors.assertClean();
  });

  test("a confirmation opens on Cancel, and a reflex A changes nothing", async ({ page }) => {
    const errors = watchConsole(page);
    const pad = await bootConsole(page);

    await pad.tap("start");
    await expect(page.getByTestId("power-menu")).toBeVisible();
    await waitForRing(page);
    await step(page, pad, "down", 3);
    expect((await ring(page)).testId).toBe("power-sign-out");

    await pad.tap("a");
    const cancel = page.getByTestId("confirm-cancel");
    await expect(cancel).toBeVisible();
    await waitForRing(page);
    expect((await ring(page)).testId).toBe("confirm-cancel");
    await expectLegend(page, { b: "Cancel", a: "Select" });
    await expectRing(page, "confirm dialog");
    await expect(page.locator("[aria-modal]")).toHaveCount(0);

    // A on the default: nothing was signed out, and the menu row has the ring back.
    await pad.tap("a");
    await expect(cancel).toHaveCount(0);
    await waitForRing(page);
    expect((await ring(page)).testId).toBe("power-sign-out");
    await expect(page.getByTestId("power-menu")).toBeVisible();

    // B cancels too.
    await pad.tap("a");
    await expect(cancel).toBeVisible();
    await pad.tap("b");
    await expect(cancel).toHaveCount(0);
    await waitForRing(page);
    expect((await ring(page)).testId).toBe("power-sign-out");

    // Accepting takes a deliberate move.
    await pad.tap("a");
    await expect(cancel).toBeVisible();
    await waitForRing(page);
    await step(page, pad, "right");
    expect((await ring(page)).testId).toBe("confirm-accept");
    await step(page, pad, "left");
    expect((await ring(page)).testId).toBe("confirm-cancel");
    await pad.tap("b");

    await pad.tap("b");
    await expectSurface(page, "home");
    expect(await hasSession(page), "nobody was signed out").toBe(true);

    errors.assertClean();
  });

  test("a disabled action stays focusable and says why", async ({ page }) => {
    const errors = watchConsole(page);
    const pad = await bootConsole(page);

    await pad.tap("start");
    await expect(page.getByTestId("power-menu")).toBeVisible();
    await waitForRing(page);
    const sleep = await ring(page);
    expect(sleep.testId).toBe("power-sleep");
    expect(sleep.disabled, "a browser cannot sleep the PC").toBe(true);

    await pad.tap("a");
    const toast = page.getByTestId("console-toast").first();
    await expect(toast).toBeVisible();
    await expect(toast).toContainText("Only available in the desktop app.");
    // No confirmation was opened for something that cannot run.
    await expect(page.getByTestId("confirm-cancel")).toHaveCount(0);
    expect((await ring(page)).testId).toBe("power-sleep");

    errors.assertClean();
  });

  test("Exit Console mode leaves for the desktop library", async ({ page }) => {
    const errors = watchConsole(page);
    const pad = await bootConsole(page);

    await pad.tap("start");
    await expect(page.getByTestId("power-menu")).toBeVisible();
    await waitForRing(page);
    await step(page, pad, "down", 4);
    expect((await ring(page)).testId).toBe("power-exit");
    await pad.tap("a");

    // Leaving is safe, so there is no second question.
    await expect.poll(() => hash(page)).toBe("#/library");
    await expect(page.getByLabel("Sidebar")).toBeVisible();
    await expect(page.locator(".cx-root")).toHaveCount(0);

    errors.assertClean();
  });

  test("the legend says what the buttons do, surface by surface", async ({ page }) => {
    const errors = watchConsole(page);
    const pad = await bootConsole(page);

    // Home: Start is the menu, Y is search, A opens the tile, B is not offered.
    let map = await legendMap(page);
    expect(map).toEqual({ start: "Menu", y: "Search", a: "Details" });
    const homeNode = await ringHandle(page);
    await pad.tap("b");
    await settle(page);
    await expectSurface(page, "home");
    expect(await holdsRing(page, homeNode), "B on Home does nothing, as the legend says").toBe(true);

    // Every other surface: what the legend offers is what the button does.
    const visit: Array<{ name: string; open: () => Promise<void> }> = [
      { name: "library", open: () => pad.tap("rb") },
      { name: "downloads", open: () => pad.tap("rb") },
      { name: "notifications", open: () => pad.tap("rb") },
      { name: "settings", open: () => pad.tap("rb") },
    ];
    for (const { name, open } of visit) {
      await open();
      await expectSurface(page, name);
      await settle(page);
      map = await legendMap(page);
      expect(map.start, `${name}: Start`).toBe("Menu");
      expect(map.b, `${name}: B`).toBeTruthy();

      if (map.y === "Search") {
        await pad.tap("y");
        await expectSurface(page, "search");
        // Search is where Y would lead, so its own legend no longer offers it.
        expect((await legendMap(page)).y, "search: Y is not Search on Search").not.toBe("Search");
        await pad.tap("b");
        await expectSurface(page, name);
      }
      await pad.tap("start");
      await expect(page.getByTestId("power-menu")).toBeVisible();
      await expectLegend(page, { b: "Back", a: "Select" });
      await pad.tap("b");
      await expect(page.getByTestId("power-menu")).toHaveCount(0);
      await expectSurface(page, name);
      // Back with the menu closed: the same legend as before it opened.
      await expect.poll(() => legendMap(page)).toEqual(map);
    }

    // B on a tab root is offered, and it goes Home.
    await backToRoot(page, pad, "settings");
    expect((await legendMap(page)).b).toBe("Back");
    await pad.tap("b");
    await expectSurface(page, "home");

    errors.assertClean();
  });

  // Regression: the pad loop once flagged every action as an auto-repeat, and
  // the scope dropped A, B and every shortcut as "held". Only the D-pad worked.
  test("every pad button acts on its first press", async ({ page }) => {
    const errors = watchConsole(page);
    const pad = await bootConsole(page);
    const overlay = page.locator(".cx-overlay");

    await pad.tap("a");
    await expectSurface(page, "game");
    await pad.tap("b");
    await expectSurface(page, "home");
    await pad.tap("y");
    await expectSurface(page, "search");
    await pad.tap("b");
    await expectSurface(page, "home");
    await pad.tap("rb");
    await expectSurface(page, "library");
    // X is contextual: on Library it opens "Filter & sort".
    expect((await legendMap(page)).x).toBe("Filter & sort");
    await pad.tap("x");
    await expect(overlay).toHaveCount(1);
    await pad.tap("b");
    await expect(overlay).toHaveCount(0);
    await expectSurface(page, "library");
    await pad.tap("lb");
    await expectSurface(page, "home");
    await pad.tap("start");
    await expect(page.getByTestId("power-menu")).toBeVisible();
    await pad.tap("b");
    await expect(page.getByTestId("power-menu")).toHaveCount(0);
    // Guide is the same menu.
    await pad.tap("home");
    await expect(page.getByTestId("power-menu")).toBeVisible();
    await pad.tap("b");
    await expect(page.getByTestId("power-menu")).toHaveCount(0);
    await expectSurface(page, "home");

    errors.assertClean();
  });

  test("holding the D-pad repeats, a tap moves once", async ({ page }) => {
    const errors = watchConsole(page);
    const pad = await bootConsole(page);

    await step(page, pad, "down");
    const rail = activeHost(page).getByTestId("home-rail-library");
    const indexOf = () =>
      rail.evaluate((element) => Array.from(element.querySelectorAll("[data-cx-focus]")).indexOf(document.activeElement as Element));
    expect(await indexOf()).toBe(0);

    await pad.tap("right");
    await settle(page);
    expect(await indexOf(), "a tap is one step").toBe(1);

    // 380 ms before the first repeat, then one step every 110 ms or so.
    await pad.hold("right", 1100);
    await settle(page);
    const after = await indexOf();
    expect(after, "a held D-pad keeps moving").toBeGreaterThanOrEqual(4);
    await expectRing(page, "after a held D-pad");

    // The left stick is the same input.
    await pad.setStick("left", -1, 0);
    await page.waitForTimeout(120);
    await pad.setStick("left", 0, 0);
    await settle(page);
    expect(await indexOf(), "the stick moves the ring once per flick").toBe(after - 1);

    errors.assertClean();
  });

  test("the keyboard mirrors the pad: arrows, Enter, Esc, Q/E, Tab", async ({ page }) => {
    const errors = watchConsole(page);
    await bootConsole(page);
    const press = async (key: string) => {
      await page.keyboard.press(key);
      await settle(page);
    };

    const first = await ringId(page);
    await press("ArrowRight");
    const second = await ringId(page);
    expect(second).not.toBe(first);
    await press("ArrowLeft");
    expect(await ringId(page)).toBe(first);
    await press("ArrowDown");
    expect((await ring(page)).within).toBe("home-rail-library");
    await press("ArrowUp");
    expect(await ringId(page)).toBe(first);
    await expectRing(page, "keyboard moves");

    // The legend follows the device in the player's hands.
    await expect(page.locator("[data-cx-legend] .cx-glyph[data-key='a']")).toHaveText("Enter");
    await expect(page.locator(".cx-root")).toHaveAttribute("data-cx-input", "keyboard");

    await press("Enter");
    await expectSurface(page, "game");
    await press("Escape");
    await expectSurface(page, "home");
    expect(await ringId(page)).toBe(first);

    await press("e");
    await expectSurface(page, "library");
    await press("e");
    await expectSurface(page, "downloads");
    await press("q");
    await expectSurface(page, "library");
    await press("q");
    await expectSurface(page, "home");

    await press("Tab");
    await expect(page.getByTestId("power-menu")).toBeVisible();
    await press("ArrowDown");
    expect((await ring(page)).testId).toBe("power-restart");
    await press("Escape");
    await expect(page.getByTestId("power-menu")).toHaveCount(0);
    await press("F1");
    await expect(page.getByTestId("power-menu")).toBeVisible();
    await press("Backspace");
    await expect(page.getByTestId("power-menu")).toHaveCount(0);

    await press("y");
    await expectSurface(page, "search");

    errors.assertClean();
  });

  test("a pad that is unplugged and plugged back keeps driving the same screen", async ({ page }) => {
    const errors = watchConsole(page);
    const pad = await bootConsole(page);

    await step(page, pad, "right");
    const before = await ringId(page);
    await pad.disconnect();
    await pad.connect();
    await step(page, pad, "right");
    expect(await ringId(page)).not.toBe(before);
    await step(page, pad, "left");
    expect(await ringId(page)).toBe(before);
    // Xbox glyphs for an Xbox pad.
    await expect(page.locator("[data-cx-legend] .cx-glyph[data-key='a']")).toHaveText("A");

    errors.assertClean();
  });
});

/** Library opens on its heading; this walks the ring down into the poster grid. */
async function walkIntoGrid(page: Page, pad: Awaited<ReturnType<typeof bootConsole>>): Promise<void> {
  for (let index = 0; index < 6; index += 1) {
    const inGrid = await page.evaluate(() => document.activeElement?.closest("[data-cx-grid]") !== null);
    if (inGrid) return;
    await step(page, pad, "down");
  }
  throw new Error("the ring never reached the Library grid");
}

/**
 * A tab screen may use B for a step of its own first (Library climbs back to
 * the top of the wall). Press B until the legend offers the plain "Back".
 */
async function backToRoot(page: Page, pad: Awaited<ReturnType<typeof bootConsole>>, name: string): Promise<void> {
  for (let index = 0; index < 4; index += 1) {
    await settle(page);
    if ((await legendMap(page)).b === "Back") return;
    await pad.tap("b");
    await expectSurface(page, name);
  }
  throw new Error(`${name}: B never became a plain Back`);
}

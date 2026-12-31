import { expect, test } from "@playwright/test";

import { signInAsAdmin, watchConsole } from "./helpers";

test.describe("navigation and Console mode", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("renders the main routes without console errors, then enters and leaves Console mode", async ({ page }) => {
    const errors = watchConsole(page);

    const routes: Array<[string, string]> = [
      ["/downloads", "Downloads"],
      ["/settings", "Settings"],
      ["/news", "News"],
      ["/admin/scan", "Library scan"],
    ];

    for (const [route, heading] of routes) {
      await page.goto(`/#${route}`);
      await expect(page.getByRole("heading", { name: heading, level: 1 })).toBeVisible();
    }

    await page.goto("/");
    await page.getByRole("button", { name: "Console mode" }).click();
    // The Console opens on Home with something under the ring.
    const root = page.locator(".cx-root");
    await expect(root).toHaveAttribute("data-cx-surface", "home");
    await expect(page).toHaveURL(/#\/console/);
    await page.waitForFunction(() => document.activeElement?.matches(".cx-root [data-cx-focus]"));

    // Back at the root stays in the Console; leaving is a choice in the menu.
    await page.keyboard.press("Escape");
    await expect(root).toHaveAttribute("data-cx-surface", "home");
    await page.keyboard.press("Tab");
    await expect(page.getByTestId("power-menu")).toBeVisible();
    const exit = page.getByTestId("power-exit");
    await expect(async () => {
      if (!(await exit.evaluate((node) => node === document.activeElement))) await page.keyboard.press("ArrowDown");
      expect(await exit.evaluate((node) => node === document.activeElement)).toBe(true);
    }).toPass();
    await page.keyboard.press("Enter");
    await expect(root).toHaveCount(0);
    await expect(page).not.toHaveURL(/console|bigpicture/);

    errors.assertClean();
  });
});

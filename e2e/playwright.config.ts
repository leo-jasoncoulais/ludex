import { existsSync } from "node:fs";

import { defineConfig, devices } from "@playwright/test";

/**
 * Browser E2E suite.
 *
 * The server and its fixtures are started by scripts/e2e.sh, which exports
 * LUDEX_E2E_BASE_URL and the tokens/URLs used by the tests. Playwright does not
 * start the server itself: the harness needs two isolated servers (one already
 * set up, one fresh for the setup flow) and a local HTTP server for ingest.
 */
const baseURL = process.env.LUDEX_E2E_BASE_URL ?? "http://127.0.0.1:8080";

/**
 * A machine with a pre-installed Chromium that is not the revision this
 * Playwright pins (a sandbox, an offline box) can point the suite at it:
 * `LUDEX_E2E_CHROMIUM=/path/to/chrome`. The well-known sandbox path is picked
 * up by itself when it exists; the ffmpeg that records failure videos is
 * pinned the same way, so videos are off there. CI installs the pinned
 * browser and has neither, so nothing changes there.
 */
const SANDBOX_CHROMIUM = "/opt/pw-browsers/chromium_headless_shell";
const sandbox = !process.env.CI && !process.env.LUDEX_E2E_CHROMIUM && existsSync(SANDBOX_CHROMIUM);
const executablePath = process.env.LUDEX_E2E_CHROMIUM || (sandbox ? SANDBOX_CHROMIUM : undefined);

export default defineConfig({
  testDir: "./tests",
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "playwright-report" }],
  ],
  outputDir: "test-results",
  use: {
    baseURL,
    acceptDownloads: true,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: sandbox ? "off" : "retain-on-failure",
    actionTimeout: 10_000,
    navigationTimeout: 30_000,
    viewport: { width: 1440, height: 900 },
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        ...(executablePath ? { launchOptions: { executablePath } } : {}),
      },
    },
  ],
});

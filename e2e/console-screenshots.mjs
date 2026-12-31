#!/usr/bin/env node
/**
 * Console screenshots, overscan crops and the visual gate.
 *
 * Captures every Console screen from the *demo* build of the web UI
 * (`VITE_USE_MOCKS=true`, no server, no archive) at the three TV resolutions:
 * 1280x720, 1920x1080 and 3840x2160. The Console is driven the way a player
 * drives it: a fake gamepad on `navigator.getGamepads()`, so the legend shows
 * pad glyphs and every overlay is opened by a real press.
 *
 *   node e2e/console-screenshots.mjs               # build, capture, write the baselines
 *   node e2e/console-screenshots.mjs --skip-build  # reuse apps/web/dist (must be a demo build)
 *   node e2e/console-screenshots.mjs --only 1080   # one resolution (720 | 1080 | 2160 | all)
 *   node e2e/console-screenshots.mjs --views home,power
 *   node e2e/console-screenshots.mjs --previews /tmp/out   # also write lossless 1080p frames there
 *
 * Visual gate: every view is compared against its approved baseline instead of
 * being overwritten. The comparison tolerates font rasterisation and palette
 * noise (see `GATE_TOLERANCE`) and fails on anything larger, which is what a
 * layout regression is.
 *
 *   node e2e/console-screenshots.mjs --gate --only 720
 *   LUDEX_VISUAL_UPDATE=1 node e2e/console-screenshots.mjs --gate   # re-approve
 *
 * Output:
 *   docs/assets/screenshots/console/<view>-<height>.png
 *   docs/assets/screenshots/console/<view>-<height>-overscan.png  (5 % crop of each side)
 *   docs/assets/screenshots/console/manifest.json                 (one entry per image)
 *   e2e/test-results/console-visual-gate/<frame>.diff.png         (gate failure)
 *   e2e/test-results/console-visual-gate/<frame>.actual.png       (gate failure)
 */
import { spawn, execFileSync } from "node:child_process";
import { createServer } from "node:net";
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import sharp from "sharp";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..");
const OUT = join(ROOT, "docs", "assets", "screenshots", "console");
/** The band a TV may crop on each side; the default Console safe area. */
const SAFE = 0.05;
const FIXED_TIME = "2026-11-16T10:24:00Z";

const args = process.argv.slice(2);
const option = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? (args[index + 1] ?? null) : null;
};
const skipBuild = args.includes("--skip-build");
const gate = args.includes("--gate");
/**
 * `--gate` compares instead of writing; `LUDEX_VISUAL_UPDATE=1` turns the same
 * command back into the approval run, so one command re-approves the set after
 * a redesign and a baseline is never a hand-edited PNG.
 */
const update = process.env.LUDEX_VISUAL_UPDATE === "1";
const compareOnly = gate && !update;
const only = option("--only");
const onlyViews = option("--views")?.split(",").map((id) => id.trim()).filter(Boolean) ?? null;
const previews = option("--previews");

const RESOLUTIONS = [
  { height: 720, width: 1280 },
  { height: 1080, width: 1920 },
  { height: 2160, width: 3840 },
];

/**
 * The sandbox image ships one Chromium build under /opt/pw-browsers; CI
 * installs the build Playwright pins. Use the former only when it is there and
 * this is not CI.
 */
const SANDBOX_CHROMIUM = "/opt/pw-browsers/chromium_headless_shell";
const executablePath =
  process.env.LUDEX_E2E_CHROMIUM || (!process.env.CI && existsSync(SANDBOX_CHROMIUM) ? SANDBOX_CHROMIUM : undefined);

/* ---------------------------------- views --------------------------------- */

const SETTINGS_SECTIONS = ["general", "display", "audio", "controllers", "library", "home", "downloads", "system"];

/**
 * One entry per screenshot. `steps` run after `ready` is on screen:
 *   ["tap", button]        one pad press
 *   ["walk", selector]     D-pad to that element
 *   ["wait", selector]     until it is on screen
 * Demo data (lib/mock): HITMAN 3 (7) is installed, Chrono Trigger (1) is not.
 */
const VIEWS = [
  { id: "home", label: "Home, the first rail", route: "/console", ready: "[data-testid='home-hero']" },
  {
    id: "home-rail-2",
    label: "Home, the second rail under the ring",
    route: "/console",
    ready: "[data-testid='home-hero']",
    steps: [["tap", "down"], ["tap", "right"]],
  },
  { id: "library", label: "Library grid", route: "/console/library", ready: "[data-cx-grid] [data-game-id]" },
  {
    id: "library-filters",
    label: "Library, the Filter & sort sheet",
    route: "/console/library",
    ready: "[data-cx-grid] [data-game-id]",
    steps: [["tap", "x"], ["wait", "[data-testid='library-filter-sheet']"], ["tap", "down"]],
  },
  {
    id: "search",
    label: "Search, a query typed on the pad and its results",
    route: "/console/search",
    ready: "[data-search-key='a']",
    steps: [["walk", "[data-search-key='c']"], ["tap", "a"], ["walk", "[data-search-key='o']"], ["tap", "a"], ["wait", "[data-testid='search-count']"]],
  },
  { id: "collections", label: "Collections", route: "/console/collections", ready: "[data-testid^='collection-']" },
  { id: "collection", label: "One collection", route: "/console/collections/1", ready: "[data-testid='collection-title']" },
  { id: "game", label: "Game page, installed (Play)", route: "/console/game/7", ready: "[data-testid='game-primary']" },
  { id: "game-install", label: "Game page, not installed (Install)", route: "/console/game/1", ready: "[data-testid='game-primary']" },
  {
    id: "game-install-sheet",
    label: "Game page, the install sheet",
    route: "/console/game/1",
    ready: "[data-testid='game-primary']",
    steps: [["tap", "a"], ["wait", "[data-testid='game-install-sheet']"]],
  },
  {
    id: "game-properties",
    label: "Game page, Properties of an installed game",
    route: "/console/game/7",
    ready: "[data-testid='game-primary']",
    steps: [["tap", "rb"], ["tap", "rb"], ["tap", "rb"], ["tap", "rb"], ["wait", "[data-testid='game-tab-properties'][aria-selected='true']"], ["tap", "down"]],
  },
  { id: "downloads", label: "Downloads, a running install, the queue and history", route: "/console/downloads", ready: "[data-testid='downloads-hero']" },
  { id: "notifications", label: "Notifications and this device's activity", route: "/console/notifications", ready: "[data-testid^='notification-']" },
  ...SETTINGS_SECTIONS.map((section) => ({
    id: section === "general" ? "settings" : `settings-${section}`,
    label: `Settings › ${section[0].toUpperCase()}${section.slice(1)}`,
    route: section === "general" ? "/console/settings" : `/console/settings/${section}`,
    ready: `[data-testid='settings-pane-${section}']`,
    // The ring goes into the rows: that is where a setting is read and changed.
    steps: [["tap", "a"]],
  })),
  { id: "power", label: "Power menu", route: "/console/power", ready: "[data-testid='power-menu']" },
  {
    id: "confirm",
    label: "Confirmation (Sign out), open on Cancel",
    route: "/console/power",
    ready: "[data-testid='power-menu']",
    steps: [["walk", "[data-testid='power-sign-out']"], ["tap", "a"], ["wait", "[data-testid='confirm-cancel']"]],
  },
  {
    id: "keyboard",
    label: "On-screen keyboard (new collection)",
    route: "/console/collections",
    ready: "[data-testid='collections-create']",
    steps: [["walk", "[data-testid='collections-create']"], ["tap", "a"], ["wait", "[data-testid='osk-field']"], ["tap", "a"], ["tap", "right"], ["tap", "a"], ["tap", "down"]],
  },
  { id: "pairing", label: "Signed out: pair with a code", route: "/console", ready: "[data-testid='pairing-code']", signedOut: true },
  {
    id: "account",
    label: "Signed out: sign in with an account",
    route: "/console",
    ready: "[data-testid='pairing-code']",
    signedOut: true,
    steps: [["tap", "a"], ["wait", "[data-testid='gate-account']"]],
  },
  { id: "first-run", label: "First launch: scale and safe area", route: "/console", ready: "[data-testid='gate-first-run']", firstRun: true },
  { id: "offline", label: "Home while this device is offline", route: "/console", ready: "[data-testid='home-hero']", offline: true },
];

/**
 * How much two frames may differ before the gate calls it a regression.
 *
 * Frames are compared after both are scaled to `width` and blurred by `blur`,
 * which absorbs sub-pixel text rasterisation. A pixel counts as changed past
 * `perChannel`; the frame fails past `maxRatio` changed pixels. A moved tile, a
 * missing rail or a wrong colour changes several percent; a ticking download
 * figure or a hinting difference stays an order of magnitude under the limit.
 */
const GATE_TOLERANCE = { perChannel: 24, maxRatio: 0.005, width: 720, blur: 1 };

/** Where a failed frame's diff is written for the reviewer. */
const GATE_OUT = join(ROOT, "e2e", "test-results", "console-visual-gate");

/* --------------------------------- plumbing -------------------------------- */

function log(message) {
  process.stdout.write(`${message}\n`);
}

/** Ends the run with a message; the `finally` below still stops the server and the browser. */
function fail(message) {
  throw new Error(message);
}

/**
 * The preview port is on screen (the gates and Settings › System print the
 * server address), so it is part of the picture: the same one every run, and
 * any free one only when that is taken.
 */
const PREFERRED_PORT = 4317;

function freePort(preferred = PREFERRED_PORT) {
  return new Promise((resolvePromise, reject) => {
    const server = createServer();
    server.on("error", (error) => {
      if (preferred !== 0) freePort(0).then(resolvePromise, reject);
      else reject(error);
    });
    server.listen(preferred, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolvePromise(port));
    });
  });
}

async function waitForHttp(url, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      /* not listening yet */
    }
    await new Promise((done) => setTimeout(done, 250));
  }
  throw new Error(`timed out waiting for ${url}`);
}

function run(command, argv, { env = {} } = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, argv, { cwd: ROOT, env: { ...process.env, ...env }, stdio: "inherit" });
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolvePromise() : reject(new Error(`${command} exited ${code}`))));
  });
}

function commit() {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

/* ------------------------------ page-side setup ----------------------------- */

/** Seeds the demo session. Runs before the bundle on every document. */
function seedSession({ signedOut, firstRun, offline }) {
  // Online state is part of the picture: pin it, like the clock.
  try {
    Object.defineProperty(navigator, "onLine", { get: () => !offline, configurable: true });
  } catch {
    /* read-only in some engines */
  }
  if (signedOut) {
    for (const key of Object.keys(localStorage)) if (key.includes("token")) localStorage.removeItem(key);
  } else {
    localStorage.setItem("ludex.token", "mock.1.0");
  }
  // The demo's install simulator (lib/mock-install.ts) moves its jobs once a
  // second at a random speed, and a figure that gains a digit moves the text
  // after it. Stills need the seeded state, so that one timer never starts;
  // it is told apart by a message only the simulator writes.
  const nativeSetInterval = window.setInterval.bind(window);
  window.setInterval = (callback, delay, ...rest) =>
    delay === 1000 && typeof callback === "function" && String(callback).includes("Verifying archive")
      ? 0
      : nativeSetInterval(callback, delay, ...rest);
  localStorage.setItem("ludex.locale", "en");
  // Stills, not motion evidence: with motion off nothing is caught mid-fade.
  localStorage.setItem("ludex.motion", "off");
  if (firstRun) localStorage.removeItem("ludex.console.firstRunDone");
  else localStorage.setItem("ludex.console.firstRunDone", "1");
  localStorage.setItem("ludex.pwa.installDismissedAt", "1");
  localStorage.setItem("ludex.onboarding.gettingStartedDismissed", "1");
  sessionStorage.setItem("ludex.onboarding.skipped", "1");
}

/**
 * A standard-mapping gamepad on `navigator.getGamepads()`: the same contract
 * as `e2e/pad.ts`, kept inline because this script is plain JavaScript.
 */
function installPad() {
  const NAMES = { a: 0, b: 1, x: 2, y: 3, lb: 4, rb: 5, lt: 6, rt: 7, back: 8, start: 9, up: 12, down: 13, left: 14, right: 15, home: 16 };
  const pad = {
    index: 0,
    id: "Xbox 360 Controller (XInput STANDARD GAMEPAD)",
    mapping: "standard",
    connected: true,
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0, touched: false })),
    timestamp: 0,
  };
  Object.defineProperty(navigator, "getGamepads", { configurable: true, value: () => [pad, null, null, null] });
  const frames = (count) =>
    new Promise((done) => {
      let left = count;
      const tick = () => {
        left -= 1;
        if (left <= 0) done();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  const set = (name, on) => {
    const button = pad.buttons[NAMES[name]];
    if (!button) throw new Error(`unknown pad button "${name}"`);
    button.pressed = on;
    button.touched = on;
    button.value = on ? 1 : 0;
    pad.timestamp = performance.now();
  };
  window.__shotPad = {
    async tap(name) {
      // A press must land on a frame the pad loop has already polled once.
      await frames(2);
      set(name, true);
      await frames(3);
      set(name, false);
      await frames(3);
    },
  };
  window.addEventListener("load", () => {
    const event = new Event("gamepadconnected");
    Object.defineProperty(event, "gamepad", { value: pad });
    window.dispatchEvent(event);
  });
}

/* -------------------------------- page driving ------------------------------ */

async function tap(page, button) {
  await page.evaluate((name) => window.__shotPad.tap(name), button);
}

/** Fonts in, every image decoded, a ring on screen, two quiet frames. */
async function settle(page, { ring = true } = {}) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    const images = Array.from(document.querySelectorAll(".cx-root img"));
    await Promise.all(
      images.map((image) =>
        image.complete
          ? image.decode?.().catch(() => undefined)
          : new Promise((done) => {
              image.addEventListener("load", done, { once: true });
              image.addEventListener("error", done, { once: true });
            }),
      ),
    );
    await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  });
  if (ring) {
    await page.waitForFunction(() => document.activeElement?.matches?.(".cx-root [data-cx-focus]"), null, { timeout: 15_000 });
  }
}

/** D-pad to `selector`: the row first, then along it. Throws when the ring stops short. */
async function walk(page, selector) {
  await page.waitForSelector(selector, { timeout: 15_000 });
  const read = () =>
    page.evaluate((target) => {
      const nodes = Array.from(document.querySelectorAll(target)).filter((node) => !node.closest("[hidden]"));
      const node = nodes[0];
      const active = document.activeElement;
      if (!node || !active) return null;
      const a = active.getBoundingClientRect();
      const b = node.getBoundingClientRect();
      return {
        done: active === node,
        key: `${Math.round(a.left)},${Math.round(a.top)},${active.textContent?.slice(0, 20)}`,
        from: { x: a.left + a.width / 2, y: a.top + a.height / 2, left: a.left, right: a.right, top: a.top, bottom: a.bottom },
        to: { x: b.left + b.width / 2, y: b.top + b.height / 2, left: b.left, right: b.right, top: b.top, bottom: b.bottom },
      };
    }, selector);
  let blocked = null;
  for (let count = 0; count < 60; count += 1) {
    const state = await read();
    if (!state) throw new Error(`walk: ${selector} is not on the page`);
    if (state.done) return;
    const { from, to } = state;
    const sameRow = Math.min(from.bottom, to.bottom) - Math.max(from.top, to.top) > 1;
    const sameColumn = Math.min(from.right, to.right) - Math.max(from.left, to.left) > 1;
    const vertical = sameRow ? null : to.y > from.y ? "down" : "up";
    const horizontal = sameColumn ? null : to.x > from.x ? "right" : "left";
    const direction = [vertical, horizontal, to.y > from.y ? "down" : "up", to.x > from.x ? "right" : "left"].find(
      (value) => value && value !== blocked,
    );
    await tap(page, direction);
    await settle(page);
    const after = await read();
    blocked = after && after.key !== state.key ? null : direction;
  }
  throw new Error(`walk: the ring never reached ${selector}`);
}

async function runSteps(page, steps) {
  for (const [kind, value] of steps) {
    if (kind === "tap") {
      await tap(page, value);
      await settle(page, { ring: false });
    } else if (kind === "walk") {
      await walk(page, value);
    } else if (kind === "wait") {
      await page.waitForSelector(value, { timeout: 15_000 });
      await settle(page, { ring: false });
    } else {
      throw new Error(`unknown step "${kind}"`);
    }
  }
}

/**
 * True when two frames differ by more than a few live pixels. The demo's
 * download figures tick; those are the real UI. A late image or a move of the
 * ring is bigger by orders of magnitude.
 */
async function framesDiffer(first, second, tolerance = 0.002) {
  const [a, b] = await Promise.all([
    sharp(first).raw().toBuffer({ resolveWithObject: true }),
    sharp(second).raw().toBuffer({ resolveWithObject: true }),
  ]);
  if (a.info.width !== b.info.width || a.info.height !== b.info.height) return true;
  const channels = a.info.channels;
  const pixels = a.info.width * a.info.height;
  let changed = 0;
  for (let index = 0; index < a.data.length; index += channels) {
    if (
      Math.abs(a.data[index] - b.data[index]) > 8 ||
      Math.abs(a.data[index + 1] - b.data[index + 1]) > 8 ||
      Math.abs(a.data[index + 2] - b.data[index + 2]) > 8
    ) {
      changed += 1;
    }
  }
  return changed / pixels > tolerance;
}

/** Captures only a frame that has stopped changing. */
async function stableScreenshot(page, { attempts = 16, interval = 250 } = {}) {
  let previous = await page.screenshot({ type: "png" });
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    await page.waitForTimeout(interval);
    const next = await page.screenshot({ type: "png" });
    if (!(await framesDiffer(previous, next))) return next;
    previous = next;
  }
  throw new Error("the console never stopped repainting; a capture would catch it mid-change");
}

/**
 * Compare one encoded frame against its approved baseline. Both sides are
 * decoded, so the comparison is on pixels, not file bytes. The changed pixels
 * are painted into a diff PNG so a failure shows its own cause.
 */
async function compareFrame(candidate, baselineFile, name) {
  const normalise = (input) =>
    sharp(input)
      .resize({ width: GATE_TOLERANCE.width, kernel: "lanczos3" })
      .blur(GATE_TOLERANCE.blur)
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

  const baseline = await normalise(baselineFile).catch(() => null);
  if (!baseline) return { name, ok: false, reason: `baseline missing: ${baselineFile}` };
  const actual = await normalise(candidate);
  if (actual.info.width !== baseline.info.width || actual.info.height !== baseline.info.height) {
    return {
      name,
      ok: false,
      reason: `size ${actual.info.width}x${actual.info.height} != baseline ${baseline.info.width}x${baseline.info.height}`,
    };
  }

  const channels = actual.info.channels;
  const pixels = actual.info.width * actual.info.height;
  const diff = Buffer.alloc(pixels * 3);
  let changed = 0;
  for (let index = 0; index < actual.data.length; index += channels) {
    const hit =
      Math.abs(actual.data[index] - baseline.data[index]) > GATE_TOLERANCE.perChannel ||
      Math.abs(actual.data[index + 1] - baseline.data[index + 1]) > GATE_TOLERANCE.perChannel ||
      Math.abs(actual.data[index + 2] - baseline.data[index + 2]) > GATE_TOLERANCE.perChannel;
    const pixel = index / channels;
    if (hit) {
      changed += 1;
      // Red on a dim grey version of the candidate: the geometry stays legible.
      diff[pixel * 3] = 255;
      diff[pixel * 3 + 1] = 32;
      diff[pixel * 3 + 2] = 32;
    } else {
      const luma = Math.round((actual.data[index] + actual.data[index + 1] + actual.data[index + 2]) / 12);
      diff[pixel * 3] = luma;
      diff[pixel * 3 + 1] = luma;
      diff[pixel * 3 + 2] = luma;
    }
  }

  const ratio = changed / pixels;
  if (ratio > GATE_TOLERANCE.maxRatio) {
    mkdirSync(GATE_OUT, { recursive: true });
    await sharp(diff, { raw: { width: actual.info.width, height: actual.info.height, channels: 3 } })
      .png()
      .toFile(join(GATE_OUT, `${name}.diff.png`));
    writeFileSync(join(GATE_OUT, `${name}.actual.png`), candidate);
  }
  return { name, ok: ratio <= GATE_TOLERANCE.maxRatio, ratio, changed, pixels };
}

/**
 * What the picture must respect, measured in the page: the element under the
 * ring, the top bar and the legend all sit inside the safe area, and nothing
 * under the Console scrolled natively. Rails bleed past the edge on purpose;
 * the ring never does.
 */
async function measure(page) {
  return page.evaluate((safeFraction) => {
    const width = window.innerWidth;
    const height = window.innerHeight;
    const insetX = Math.round(width * safeFraction);
    const insetY = Math.round(height * safeFraction);
    const root = document.querySelector(".cx-root");
    const boxes = [];
    const violations = [];
    const add = (what, element, { unscale = false } = {}) => {
      if (!element) return;
      const rect = element.getBoundingClientRect();
      if (rect.width < 1 || rect.height < 1) return;
      let { left, top, right, bottom } = rect;
      if (unscale) {
        // A focused tile grows a few percent: decoration, judged without it.
        const matrix = new DOMMatrixReadOnly(getComputedStyle(element).transform);
        const growX = (rect.width - rect.width / (Math.hypot(matrix.a, matrix.b) || 1)) / 2;
        const growY = (rect.height - rect.height / (Math.hypot(matrix.c, matrix.d) || 1)) / 2;
        left += growX;
        right -= growX;
        top += growY;
        bottom -= growY;
      }
      const box = { what, left: Math.round(left), top: Math.round(top), right: Math.round(right), bottom: Math.round(bottom) };
      boxes.push(box);
      if (box.left < insetX - 1 || box.top < insetY - 1 || box.right > width - insetX + 1 || box.bottom > height - insetY + 1) {
        violations.push(box);
      }
    };
    const active = document.activeElement;
    const focused = active instanceof HTMLElement && active.matches("[data-cx-focus]") && root?.contains(active) ? active : null;
    add("focused", focused, { unscale: true });
    for (const hint of Array.from(document.querySelectorAll("[data-cx-legend] .cx-hint"))) add("legend", hint);
    for (const item of Array.from(document.querySelectorAll(".cx-screen-host:not([hidden]) .cx-topbar [data-cx-focus]"))) add("top bar", item);
    const scrolled = Array.from(root?.querySelectorAll("*") ?? []).filter((node) => node.scrollTop !== 0 || node.scrollLeft !== 0).length;
    return {
      width,
      height,
      insetX,
      insetY,
      boxes,
      violations,
      scrolled,
      focused: focused ? (focused.getAttribute("data-testid") ?? focused.getAttribute("aria-label") ?? focused.textContent ?? "").trim().slice(0, 60) : null,
      surface: root?.getAttribute("data-cx-surface") ?? root?.getAttribute("data-cx-gate") ?? null,
    };
  }, SAFE);
}

/* ----------------------------------- main ---------------------------------- */

const started = Date.now();
let server = null;
let browser = null;

try {
  if (only && only !== "all" && !RESOLUTIONS.some((resolution) => String(resolution.height) === only)) {
    fail(`--only takes 720, 1080, 2160 or all (got "${only}")`);
  }
  const unknown = (onlyViews ?? []).filter((id) => !VIEWS.some((view) => view.id === id));
  if (unknown.length > 0) fail(`unknown view(s): ${unknown.join(", ")}`);

  if (!skipBuild) {
    log("== building the web UI with the demo adapter ==");
    await run("pnpm", ["--filter", "@ludex/web", "build"], { env: { VITE_USE_MOCKS: "true" } });
  } else if (!statSync(join(ROOT, "apps", "web", "dist", "index.html"), { throwIfNoEntry: false })) {
    fail("apps/web/dist is missing; run without --skip-build first");
  }

  log(
    compareOnly
      ? "== visual gate: every view against its approved baseline =="
      : update
        ? "== visual update: writing the approved baselines =="
        : "== capture: writing every view and the manifest ==",
  );

  const port = await freePort();
  if (port !== PREFERRED_PORT) log(`   port ${PREFERRED_PORT} is taken, serving on ${port}: frames that print the address differ by those digits`);
  const base = `http://127.0.0.1:${port}`;
  server = spawn(
    "pnpm",
    ["--filter", "@ludex/web", "exec", "vite", "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    // Its own process group: pnpm starts vite as a grandchild, and both must go.
    { cwd: ROOT, stdio: "ignore", detached: true },
  );
  server.on("error", (error) => {
    process.stderr.write(`\n✗ vite preview failed: ${error.message}\n`);
    process.exit(1);
  });
  await waitForHttp(base);

  mkdirSync(OUT, { recursive: true });
  if (previews) mkdirSync(previews, { recursive: true });
  if (compareOnly) rmSync(GATE_OUT, { recursive: true, force: true });
  browser = await chromium.launch(executablePath ? { executablePath } : {});

  const resolutions = RESOLUTIONS.filter((resolution) => !only || only === "all" || only === String(resolution.height));
  const views = VIEWS.filter((view) => !onlyViews || onlyViews.includes(view.id));
  const full = !only || only === "all";

  // A full, non-gate run owns the folder: images of views that no longer exist go.
  if (!compareOnly && full && !onlyViews) {
    const wanted = new Set(
      RESOLUTIONS.flatMap((resolution) => VIEWS.flatMap((view) => [`${view.id}-${resolution.height}.png`, `${view.id}-${resolution.height}-overscan.png`])),
    );
    for (const file of readdirSync(OUT)) {
      if (file.endsWith(".png") && !wanted.has(file)) {
        rmSync(join(OUT, file));
        log(`   removed stale ${file}`);
      }
    }
  }

  const captures = [];
  const gateResults = [];
  for (const resolution of resolutions) {
    for (const view of views) {
      const context = await browser.newContext({
        viewport: { width: resolution.width, height: resolution.height },
        deviceScaleFactor: 1,
        colorScheme: "dark",
        locale: "en-US",
        timezoneId: "UTC",
      });
      const page = await context.newPage();
      const pageErrors = [];
      page.on("pageerror", (error) => pageErrors.push(error.message));
      await page.clock.setFixedTime(new Date(FIXED_TIME));
      await page.addInitScript(seedSession, {
        signedOut: Boolean(view.signedOut),
        firstRun: Boolean(view.firstRun),
        offline: Boolean(view.offline),
      });
      await page.addInitScript(installPad);

      const name = `${view.id}-${resolution.height}`;
      let measurement;
      let raw;
      try {
        await page.goto(`${base}/?view=${view.id}#${view.route}`, { waitUntil: "domcontentloaded" });
        await page.waitForSelector(`.cx-root ${view.ready}`, { timeout: 30_000 });
        await settle(page);
        await runSteps(page, view.steps ?? []);
        await settle(page);
        measurement = await measure(page);
        raw = await stableScreenshot(page);
      } catch (error) {
        mkdirSync(GATE_OUT, { recursive: true });
        await page.screenshot({ path: join(GATE_OUT, `${name}.failed.png`) }).catch(() => undefined);
        throw new Error(`${name}: ${error.message}`);
      }

      const file = join(OUT, `${name}.png`);
      const pipeline = sharp(raw);
      if (resolution.width > 1920) pipeline.resize({ width: 1920, kernel: "lanczos3" });
      const encoded = await pipeline.png({ palette: true, quality: 80, effort: 10, compressionLevel: 9 }).toBuffer();

      // The overscan frame is what a TV that crops 5 % per side shows.
      const crop = {
        left: measurement.insetX,
        top: measurement.insetY,
        width: resolution.width - measurement.insetX * 2,
        height: resolution.height - measurement.insetY * 2,
      };
      const overscanPipeline = sharp(raw).extract(crop);
      if (resolution.width > 1920) overscanPipeline.resize({ width: 1728, kernel: "lanczos3" });
      const encodedOverscan = await overscanPipeline.png({ palette: true, quality: 80, effort: 10, compressionLevel: 9 }).toBuffer();

      if (compareOnly) {
        gateResults.push(
          await compareFrame(encoded, file, name),
          await compareFrame(encodedOverscan, join(OUT, `${name}-overscan.png`), `${name}-overscan`),
        );
      } else {
        writeFileSync(file, encoded);
        writeFileSync(join(OUT, `${name}-overscan.png`), encodedOverscan);
      }
      if (previews && resolution.height === 1080) writeFileSync(join(previews, `${view.id}.png`), raw);

      const stored = await sharp(encoded).metadata();
      captures.push({
        view: view.id,
        label: view.label,
        route: view.route,
        resolution: `${resolution.width}x${resolution.height}`,
        file: `docs/assets/screenshots/console/${name}.png`,
        overscanFile: `docs/assets/screenshots/console/${name}-overscan.png`,
        stored: `${stored.width}x${stored.height}`,
        bytes: encoded.length,
        surface: measurement.surface,
        focused: measurement.focused,
        safeArea: `${measurement.insetX}x${measurement.insetY}`,
        measured: measurement.boxes.length,
        violations: measurement.violations,
        nativeScroll: measurement.scrolled,
        pageErrors,
      });
      const problems = [
        measurement.violations.length ? `${measurement.violations.length} outside the ${SAFE * 100}% band` : null,
        measurement.scrolled ? `${measurement.scrolled} element(s) scrolled natively` : null,
        pageErrors.length ? `page errors: ${pageErrors.join(" | ")}` : null,
      ].filter(Boolean);
      log(`   ${name.padEnd(28)} ring on "${measurement.focused ?? "nothing"}"${problems.length ? `  ✗ ${problems.join("; ")}` : ""}`);
      for (const box of measurement.violations) log(`      ${box.what} ${box.left},${box.top} → ${box.right},${box.bottom}`);
      await context.close();
    }
  }

  const violations = captures.flatMap((capture) => [
    ...capture.violations.map((box) => `${capture.view}/${capture.resolution}: ${box.what} at ${box.left},${box.top} → ${box.right},${box.bottom}`),
    ...(capture.nativeScroll ? [`${capture.view}/${capture.resolution}: ${capture.nativeScroll} element(s) scrolled natively`] : []),
  ]);
  const errors = captures.flatMap((capture) => capture.pageErrors.map((error) => `${capture.view}/${capture.resolution}: ${error}`));

  // The manifest describes the whole approved set, so only a full run writes it.
  if (!compareOnly && full && !onlyViews) {
    writeFileSync(
      join(OUT, "manifest.json"),
      `${JSON.stringify(
        {
          generator: "e2e/console-screenshots.mjs",
          commit: commit(),
          generatedAt: new Date().toISOString(),
          overscan: SAFE,
          gate: GATE_TOLERANCE,
          notes: [
            "Captured from the web build compiled with VITE_USE_MOCKS=true (demo adapter, no server).",
            `Locale en-US, UTC, motion off, fixed clock at ${FIXED_TIME}, driven with a fake standard gamepad.`,
            "`-overscan` images are a 5 % crop of each side: what a TV with overscan shows.",
            "4K captures are measured at 3840x2160 and stored at 1920 px wide.",
            "`violations` must stay empty: the ring, the top bar and the legend sit inside the safe area, and nothing scrolls natively.",
          ],
          views: VIEWS.map((view) => ({ id: view.id, label: view.label, route: view.route })),
          captures,
          violations,
        },
        null,
        2,
      )}\n`,
    );
  }

  const elapsed = ((Date.now() - started) / 1000).toFixed(1);
  if (errors.length > 0) fail(`page errors while capturing:\n  ${errors.join("\n  ")}`);
  if (violations.length > 0) fail(`safe-area contract broken:\n  ${violations.join("\n  ")}`);

  if (compareOnly) {
    const failed = gateResults.filter((result) => !result.ok);
    for (const result of gateResults) {
      const detail = result.reason ?? `${(result.ratio * 100).toFixed(3)} % changed`;
      log(`   ${result.ok ? "✓" : "✗"} ${result.name.padEnd(36)} ${detail}`);
    }
    if (failed.length > 0) {
      fail(
        `${failed.length} of ${gateResults.length} frames differ from their baseline (limit ${GATE_TOLERANCE.maxRatio * 100} %).\n` +
          `  Diffs and actual frames: e2e/test-results/console-visual-gate/\n` +
          `  If the change is intended: LUDEX_VISUAL_UPDATE=1 node e2e/console-screenshots.mjs --gate`,
      );
    }
    log(`\n✓ visual gate: ${gateResults.length} frames match their baselines (${elapsed}s)`);
  } else {
    log(`\n✓ ${captures.length} views captured, ${captures.length * 2} images written to docs/assets/screenshots/console (${elapsed}s)`);
  }
} catch (error) {
  process.stderr.write(`\n✗ ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => undefined);
  if (server?.pid) {
    try {
      process.kill(-server.pid, "SIGTERM");
    } catch {
      server.kill("SIGTERM");
    }
  }
  // The preview server's handle would keep the event loop alive.
  process.exit(process.exitCode ?? 0);
}

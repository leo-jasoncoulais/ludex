import { readFileSync } from "node:fs";

import {
  expect,
  request as playwrightRequest,
  type APIRequestContext,
  type JSHandle,
  type Locator,
  type Page,
} from "@playwright/test";

import { installFakePad, type FakePad, type PadButton } from "../pad";
import { signInAsAdmin } from "./helpers";
import { seedShelf } from "./shelf-fixtures";

/**
 * Shared helpers for the Console specs (`06`–`10`).
 *
 * The Console is driven the way a player drives it: a fake standard gamepad
 * (`e2e/pad.ts`) read by the application's own polling loop, or the keyboard
 * mirror. Nothing here clicks. The helpers read what the DOM publishes:
 *
 * - `.cx-root[data-cx-surface]` names the screen on top;
 * - `.cx-screen-host[data-cx-host]` is one mounted screen (`hidden` when it is
 *   not on top);
 * - `[data-cx-focus]` is anything the ring can sit on, and the ring is real
 *   DOM focus (`document.activeElement`);
 * - `[data-cx-legend]` is the button legend of the scope that owns the pad;
 * - `[data-cx-track]` is a transform-driven scroller whose offset is mirrored
 *   in `data-cx-offset`.
 */

export const CONSOLE_ROOT = "/console";

export function consoleUrl(suffix = ""): string {
  return `/#${CONSOLE_ROOT}${suffix}`;
}

/** True when a `location.hash` still points inside the Console. */
export function isConsoleHash(hash: string): boolean {
  return hash === `#${CONSOLE_ROOT}` || hash.startsWith(`#${CONSOLE_ROOT}/`) || hash.startsWith(`#${CONSOLE_ROOT}?`);
}

export const VIEWPORTS = [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
] as const;

/** PNG IHDR dimensions; fails loudly when the file is not a PNG at all. */
export function pngSize(path: string): { width: number; height: number } {
  const bytes = readFileSync(path);
  const signature = bytes.subarray(0, 8).toString("hex");
  if (signature !== "89504e470d0a1a0a") throw new Error(`${path} is not a PNG`);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

/* ---------------------------------- data ---------------------------------- */

/**
 * The harness seeds one game, which fills neither a rail nor a grid. The
 * Console specs add two shelves through the same scan a real library uses:
 * eight favourites (the first Home rail in a browser, where nothing is
 * installed) and twenty more games, so "Ready to install" overflows its rail
 * and the Library grid has rows to scroll.
 */
export const FAVOURITES = { prefix: "Console Fav", count: 8 } as const;
export const SHELF = { prefix: "Console Shelf", count: 20 } as const;

function harnessEnv(): { directory: string; token: string; baseURL: string } {
  const directory = process.env.LUDEX_E2E_GAMES_DIR;
  const token = process.env.LUDEX_E2E_TOKEN;
  const baseURL = process.env.LUDEX_E2E_BASE_URL;
  if (!directory || !token || !baseURL) {
    throw new Error("LUDEX_E2E_GAMES_DIR, LUDEX_E2E_TOKEN and LUDEX_E2E_BASE_URL are required; run scripts/e2e.sh");
  }
  return { directory, token, baseURL };
}

async function countGames(request: APIRequestContext, token: string, prefix: string): Promise<number> {
  const response = await request.get(`/api/games?q=${encodeURIComponent(prefix)}&limit=200`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok()) return -1;
  // The server search is fuzzy: count the titles that really carry the prefix.
  const items = ((await response.json()) as { items?: Array<{ title: string }> }).items ?? [];
  return items.filter((game) => game.title.startsWith(prefix)).length;
}

/** Idempotent: every Console spec calls it in `beforeAll`, only the first one writes. */
export async function seedConsoleLibrary(): Promise<void> {
  const { directory, token, baseURL } = harnessEnv();
  const context = await playwrightRequest.newContext({ baseURL });
  try {
    if ((await countGames(context, token, FAVOURITES.prefix)) < FAVOURITES.count) {
      await seedShelf(context, { directory, token, ...FAVOURITES, bookmark: true });
    }
    if ((await countGames(context, token, SHELF.prefix)) < SHELF.count) {
      await seedShelf(context, { directory, token, ...SHELF });
    }
  } finally {
    await context.dispose();
  }
}

export interface SeededGame {
  id: number;
  title: string;
}

/** The seeded games of one shelf, by title. */
export async function shelfGames(request: APIRequestContext, prefix: string = SHELF.prefix): Promise<SeededGame[]> {
  const { token } = harnessEnv();
  const response = await request.get(`/api/games?q=${encodeURIComponent(prefix)}&limit=200`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(response.ok()).toBe(true);
  const payload = (await response.json()) as { items?: SeededGame[] };
  // The server search is fuzzy ("Console Shelf" also finds "Console Fav"): keep the shelf only.
  const games = (payload.items ?? [])
    .filter((game) => game.title.startsWith(prefix))
    .map((game) => ({ id: game.id, title: game.title }));
  if (games.length === 0) throw new Error(`no seeded game matches "${prefix}"; call seedConsoleLibrary() first`);
  return games.sort((a, b) => a.title.localeCompare(b.title));
}

export async function shelfGameIds(request: APIRequestContext, prefix: string = SHELF.prefix): Promise<number[]> {
  return (await shelfGames(request, prefix)).map((game) => game.id);
}

/* --------------------------------- booting -------------------------------- */

/**
 * Records every URL the page ever shows, from before the bundle runs. The
 * Console must replace, never push, and never leave `#/console`.
 */
export async function recordNavigation(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const log: string[] = [location.hash];
    const lengths: number[] = [history.length];
    const note = () => {
      log.push(location.hash);
      lengths.push(history.length);
    };
    for (const name of ["pushState", "replaceState"] as const) {
      const original = history[name].bind(history);
      history[name] = (...args: Parameters<History["pushState"]>) => {
        original(...args);
        note();
      };
    }
    window.addEventListener("hashchange", note);
    window.addEventListener("popstate", note);
    (window as unknown as { __cxNav: unknown }).__cxNav = { log, lengths };
  });
}

export async function navigationLog(page: Page): Promise<{ log: string[]; lengths: number[] }> {
  return page.evaluate(
    () => (window as unknown as { __cxNav: { log: string[]; lengths: number[] } }).__cxNav,
  );
}

export interface BootOptions {
  /** Skip the token: the Console then boots on its signed-out gate. */
  signedOut?: boolean;
  /** Keep the first-launch display step (the token helper normally skips it). */
  firstRun?: boolean;
  /** What must be on screen before the helper returns. Default: the shell. */
  ready?: "shell" | "none";
}

/**
 * Signs in, plugs the pad in and opens a Console URL. Returns the pad.
 * The pad is installed before `goto` because `addInitScript` only applies to
 * documents created afterwards.
 */
export async function bootConsole(page: Page, suffix = "", options: BootOptions = {}): Promise<FakePad> {
  if (options.firstRun) {
    // The token alone: `signInAsAdmin` also marks the first-launch step done.
    const token = process.env.LUDEX_E2E_TOKEN;
    if (!token) throw new Error("LUDEX_E2E_TOKEN is not set; run scripts/e2e.sh");
    await page.addInitScript((value: string) => window.localStorage.setItem("ludex.token", value), token);
  } else if (!options.signedOut) {
    await signInAsAdmin(page);
  }
  const pad = await installFakePad(page);
  await page.goto(consoleUrl(suffix));
  if (options.ready !== "none" && !options.signedOut && !options.firstRun) await waitForShell(page);
  return pad;
}

/** True when the browser holds a session token (the app scopes the key per server). */
export async function hasSession(page: Page): Promise<boolean> {
  return page.evaluate(() =>
    Object.keys(window.localStorage).some(
      (key) => key.startsWith("ludex.token") && Boolean(window.localStorage.getItem(key)),
    ),
  );
}

/**
 * `watchConsole` for a test whose subject is a refused request (a wrong
 * password, a server that is away): console errors matching `expected` are
 * counted instead of failing the test; anything else still does.
 */
export function watchConsoleExcept(page: Page, expected: RegExp) {
  const errors: string[] = [];
  let allowed = 0;
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (/favicon|Download the React DevTools|net::ERR_ABORTED/i.test(text)) return;
    if (expected.test(text)) allowed += 1;
    else errors.push(`console: ${text}`);
  });
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  return {
    expectedCount: () => allowed,
    assertClean() {
      expect(errors, `Unexpected browser errors:\n${errors.join("\n")}`).toEqual([]);
    },
  };
}

/** The shell is up and something inside it holds the ring. */
export async function waitForShell(page: Page): Promise<void> {
  await expect(page.locator(".cx-root[data-cx-surface]")).toBeVisible();
  await waitForRing(page);
}

/** Waits until a `[data-cx-focus]` element has DOM focus. */
export async function waitForRing(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const active = document.activeElement;
          return Boolean(active && active.matches("[data-cx-focus]") && active.closest(".cx-root"));
        }),
      { message: "nothing in the Console holds the ring" },
    )
    .toBe(true);
}

export async function surface(page: Page): Promise<string | null> {
  return page.locator(".cx-root").getAttribute("data-cx-surface");
}

export async function expectSurface(page: Page, name: string): Promise<void> {
  await expect(page.locator(".cx-root")).toHaveAttribute("data-cx-surface", name);
  await expect(page.locator(`.cx-screen-host[data-cx-host="${name}"]:not([hidden])`)).toHaveCount(1);
  await waitForRing(page);
}

/** The screen on top. */
export function activeHost(page: Page): Locator {
  return page.locator(".cx-screen-host:not([hidden])");
}

/* ---------------------------------- focus --------------------------------- */

export interface RingInfo {
  /** A readable identity: test id, game id, tab, key or label. */
  id: string;
  testId: string | null;
  gameId: number | null;
  tab: string | null;
  label: string;
  /** The test id of the closest ancestor that has one (a rail, a section). */
  within: string | null;
  /** The whole element is inside the viewport. */
  onScreen: boolean;
  rect: { left: number; top: number; right: number; bottom: number; width: number; height: number };
  /** Opacity of the ring pseudo-element: 1 when the ring is drawn. */
  ringOpacity: number;
  disabled: boolean;
}

/** What holds the ring right now; throws when nothing does. */
export async function ring(page: Page): Promise<RingInfo> {
  const info = await page.evaluate(() => {
    const active = document.activeElement;
    if (!(active instanceof HTMLElement) || !active.matches("[data-cx-focus]")) return null;
    const rect = active.getBoundingClientRect();
    const testId = active.getAttribute("data-testid");
    const game = active.getAttribute("data-game-id");
    const tab = active.getAttribute("data-tab");
    const key = active.getAttribute("data-osk-key");
    const label = (active.getAttribute("aria-label") ?? active.textContent ?? "").replace(/\s+/g, " ").trim();
    const within = active.parentElement?.closest("[data-testid]")?.getAttribute("data-testid") ?? null;
    const id = testId ?? (game ? `game:${game}` : tab ? `tab:${tab}` : key ? `key:${key}` : `label:${label.slice(0, 60)}`);
    return {
      id: within && !testId ? `${within}/${id}` : id,
      testId,
      gameId: game ? Number(game) : null,
      tab,
      label,
      within,
      onScreen: rect.left >= 0 && rect.top >= 0 && rect.right <= window.innerWidth && rect.bottom <= window.innerHeight,
      rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height },
      ringOpacity: Number(getComputedStyle(active, "::after").opacity),
      disabled: active.getAttribute("aria-disabled") === "true",
    };
  });
  if (!info) throw new Error("nothing in the Console holds the ring");
  return info;
}

export async function ringId(page: Page): Promise<string> {
  return (await ring(page)).id;
}

/** A handle on the focused node, to prove later that the very same node has the ring again. */
export async function ringHandle(page: Page): Promise<JSHandle<Element | null>> {
  return page.evaluateHandle(() => document.activeElement);
}

export async function holdsRing(page: Page, handle: JSHandle<Element | null>): Promise<boolean> {
  return page.evaluate((node) => node !== null && node === document.activeElement && node.isConnected, handle);
}

/** Offsets of every scroller track on the screen on top, in document order. */
export async function trackOffsets(page: Page): Promise<number[]> {
  return page.evaluate(() => {
    const host = document.querySelector(".cx-overlay") ?? document.querySelector(".cx-screen-host:not([hidden])") ?? document;
    return Array.from(host.querySelectorAll<HTMLElement>("[data-cx-track]")).map((track) =>
      Number(track.dataset.cxOffset ?? "0"),
    );
  });
}

/**
 * Waits for the Console to stop moving: no finite animation or transition is
 * running under `.cx-root`, so rectangles and the ring opacity are final.
 * Endless loops (a spinner, the keyboard caret) do not count.
 */
export async function settle(page: Page): Promise<void> {
  await page.waitForFunction(
    () => {
      const root = document.querySelector(".cx-root");
      if (!root) return false;
      return !document.getAnimations().some((animation) => {
        if (animation.playState !== "running") return false;
        const effect = animation.effect;
        if (!(effect instanceof KeyframeEffect) || !effect.target || !root.contains(effect.target)) return false;
        const end = effect.getComputedTiming().endTime;
        return typeof end === "number" && Number.isFinite(end);
      });
    },
    null,
    { timeout: 10_000 },
  );
  // One more frame so a focus change scheduled by the last transition lands.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null)))));
}

/* --------------------------------- legend --------------------------------- */

export interface LegendEntry {
  keys: string[];
  label: string;
}

/** The legend as published: one entry per hint, keys as pad key names. */
export async function legend(page: Page): Promise<LegendEntry[]> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll("[data-cx-legend] .cx-hint")).map((hint) => ({
      keys: Array.from(hint.querySelectorAll(".cx-glyph")).map(
        (glyph) => glyph.getAttribute("data-key") ?? glyph.getAttribute("data-shape") ?? "?",
      ),
      label: hint.querySelector(".cx-hint-label")?.textContent?.trim() ?? "",
    })),
  );
}

/** The legend as `{ a: "Play", b: "Back", ... }`. */
export async function legendMap(page: Page): Promise<Record<string, string>> {
  const map: Record<string, string> = {};
  for (const entry of await legend(page)) for (const key of entry.keys) map[key] = entry.label;
  return map;
}

export async function expectLegend(page: Page, expected: Record<string, string>): Promise<void> {
  await expect.poll(() => legendMap(page), { message: "the legend does not match the surface" }).toEqual(expected);
}

/* -------------------------------- navigation ------------------------------ */

type Direction = "up" | "down" | "left" | "right";

/** One D-pad step, then wait until the ring and every track have stopped. */
export async function step(page: Page, pad: FakePad, input: PadButton, times = 1): Promise<void> {
  for (let index = 0; index < times; index += 1) {
    await pad.tap(input);
    await settle(page);
  }
}

/**
 * Walks the ring to `target` with the D-pad, the way a player would: get on
 * the right row first, then along it. Fails when the ring stops making
 * progress, which is what an unreachable control looks like.
 */
export async function walkTo(page: Page, pad: FakePad, target: Locator, options: { maxSteps?: number; order?: "vertical" | "horizontal" } = {}): Promise<void> {
  const maxSteps = options.maxSteps ?? 60;
  const handle = await target.first().elementHandle({ timeout: 10_000 });
  if (!handle) throw new Error("walkTo: the target does not exist");
  const read = () =>
    page.evaluate((node) => {
      const active = document.activeElement;
      if (!(active instanceof HTMLElement) || !(node instanceof HTMLElement)) return null;
      const a = active.getBoundingClientRect();
      const b = node.getBoundingClientRect();
      return {
        done: active === node,
        from: { x: a.left + a.width / 2, y: a.top + a.height / 2, w: a.width, h: a.height, left: a.left, right: a.right, top: a.top, bottom: a.bottom },
        to: { x: b.left + b.width / 2, y: b.top + b.height / 2, left: b.left, right: b.right, top: b.top, bottom: b.bottom },
      };
    }, handle);

  let blocked: Direction | null = null;
  for (let count = 0; count < maxSteps; count += 1) {
    const state = await read();
    if (!state) throw new Error("walkTo: nothing holds the ring");
    if (state.done) return;
    const { from, to } = state;
    const overlapY = Math.min(from.bottom, to.bottom) - Math.max(from.top, to.top) > 1;
    const overlapX = Math.min(from.right, to.right) - Math.max(from.left, to.left) > 1;
    const vertical: Direction | null = overlapY ? null : to.y > from.y ? "down" : "up";
    const horizontal: Direction | null = overlapX ? null : to.x > from.x ? "right" : "left";
    const preferred = options.order === "horizontal" ? [horizontal, vertical] : [vertical, horizontal];
    const fallback: Direction[] = [to.y > from.y ? "down" : "up", to.x > from.x ? "right" : "left"];
    const candidates = [...preferred, ...fallback].filter((value): value is Direction => value !== null && value !== blocked);
    const direction = candidates[0];
    if (!direction) throw new Error("walkTo: no direction left to try");
    const before = await ringId(page);
    const beforeRect = JSON.stringify(from);
    await pad.tap(direction);
    await settle(page);
    const after = await read();
    const moved = after !== null && ((await ringId(page)) !== before || JSON.stringify(after.from) !== beforeRect);
    blocked = moved ? null : direction;
  }
  throw new Error(`walkTo: the ring did not reach the target in ${maxSteps} steps (stopped on ${await ringId(page)})`);
}

/* --------------------------- on-screen keyboard --------------------------- */

const OSK_KEY = "[data-cx-scope^='keyboard-'] [data-osk-key]";

async function oskHas(page: Page, char: string): Promise<boolean> {
  return page.evaluate(
    ({ selector, wanted }) =>
      Array.from(document.querySelectorAll(selector)).some((key) => key.getAttribute("data-osk-key") === wanted),
    { selector: OSK_KEY, wanted: char },
  );
}

function oskKey(page: Page, char: string): Locator {
  return page.locator(`[data-cx-scope^='keyboard-'] [data-osk-key=${JSON.stringify(char)}]`);
}

/**
 * Types `text` on the on-screen keyboard with the pad only: the D-pad walks to
 * each key and A presses it; LB shifts for a capital, RB switches to symbols,
 * Y is the space bar. No physical key is involved.
 */
export async function oskType(page: Page, pad: FakePad, text: string): Promise<void> {
  await expect(page.getByTestId("osk-field")).toBeVisible();
  for (const char of Array.from(text)) {
    if (char === " ") {
      await pad.tap("y");
      continue;
    }
    let symbols = false;
    if (!(await oskHas(page, char))) {
      if (char !== char.toLowerCase() && char === char.toUpperCase()) {
        await pad.tap("lb");
      } else {
        await pad.tap("rb");
        symbols = true;
      }
      await expect.poll(() => oskHas(page, char), { message: `the keyboard has no "${char}" key` }).toBe(true);
    }
    await waitForRing(page);
    await walkTo(page, pad, oskKey(page, char), { maxSteps: 24 });
    await pad.tap("a");
    if (symbols) await pad.tap("rb");
    await waitForRing(page);
  }
}

/** What the keyboard field shows (bullets for a password). */
export async function oskValue(page: Page): Promise<string> {
  return (await page.getByTestId("osk-field").locator(".cx-osk-value").textContent()) ?? "";
}

/* ----------------------------- ten-foot contract --------------------------- */

export interface ContractOptions {
  /** Skip the ring checks (a surface with nothing to focus, e.g. the boot gate). */
  noRing?: boolean;
}

/**
 * The ten-foot contract, measured in the page. Returns one line per violation;
 * an empty list is a pass.
 *
 * - no rendered text below 20 console units;
 * - the focused element is fully on screen, inside the safe band, and its ring
 *   is drawn;
 * - nothing under `.cx-root` scrolls natively (`overflow: auto|scroll`, or a
 *   non-zero `scrollTop`/`scrollLeft`);
 * - no `backdrop-filter`, no blur filter;
 * - every transition and animation only touches `transform` and `opacity`;
 * - no `<input>`, `<textarea>`, `<select>`, nothing `aria-modal`.
 */
export async function contractViolations(page: Page, options: ContractOptions = {}): Promise<string[]> {
  return page.evaluate((opts) => {
    const out = new Set<string>();
    const root = document.querySelector<HTMLElement>(".cx-root");
    if (!root) return ["no .cx-root on the page"];

    const rootStyle = getComputedStyle(root);
    const scale = Number.parseFloat(rootStyle.getPropertyValue("--cx-scale")) || 1;
    const safe = Number.parseFloat(rootStyle.getPropertyValue("--cx-safe")) || 5;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const unit = Math.min(vw / 1920, vh / 1080) * scale;
    const floor = 20 * unit;
    const ALLOWED = new Set(["transform", "opacity"]);

    const name = (element: Element): string => {
      const cls = typeof element.className === "string" ? element.className.trim().split(/\s+/).slice(0, 3).join(".") : "";
      const testId = element.getAttribute("data-testid");
      return `${element.tagName.toLowerCase()}${cls ? `.${cls}` : ""}${testId ? `[${testId}]` : ""}`;
    };
    const seconds = (value: string): number => {
      const trimmed = value.trim();
      const parsed = Number.parseFloat(trimmed);
      if (!Number.isFinite(parsed)) return 0;
      return trimmed.endsWith("ms") ? parsed / 1000 : parsed;
    };
    const list = (value: string): string[] => value.split(",").map((item) => item.trim());

    // Declared keyframes, by name, with the properties they animate.
    const keyframes = new Map<string, Set<string>>();
    const collect = (rules: CSSRuleList) => {
      for (const rule of Array.from(rules)) {
        if (rule instanceof CSSKeyframesRule) {
          const properties = keyframes.get(rule.name) ?? new Set<string>();
          for (const frame of Array.from(rule.cssRules)) {
            const style = (frame as CSSKeyframeRule).style;
            for (let index = 0; index < style.length; index += 1) properties.add(style[index] ?? "");
          }
          keyframes.set(rule.name, properties);
        } else if ("cssRules" in rule) {
          try {
            collect((rule as CSSGroupingRule).cssRules);
          } catch {
            /* a rule without readable children declares nothing we can read */
          }
        }
      }
    };
    for (const sheet of Array.from(document.styleSheets)) {
      try {
        collect(sheet.cssRules);
      } catch {
        /* cross-origin sheet: not ours */
      }
    }

    const checkMotion = (style: CSSStyleDeclaration, label: string) => {
      const properties = list(style.transitionProperty);
      const durations = list(style.transitionDuration);
      properties.forEach((property, index) => {
        const duration = seconds(durations[index % durations.length] ?? "0s");
        if (duration <= 0 || property === "none" || ALLOWED.has(property)) return;
        out.add(`transition on "${property}" (${durations[index % durations.length]}): ${label}`);
      });
      const names = list(style.animationName);
      const animationDurations = list(style.animationDuration);
      names.forEach((animation, index) => {
        if (animation === "none") return;
        if (seconds(animationDurations[index % animationDurations.length] ?? "0s") <= 0) return;
        const properties = keyframes.get(animation);
        if (!properties) return;
        for (const property of properties) {
          if (ALLOWED.has(property) || property === "animation-timing-function") continue;
          out.add(`animation "${animation}" animates "${property}": ${label}`);
        }
      });
    };

    const elements = [root, ...Array.from(root.querySelectorAll<HTMLElement>("*"))];
    for (const element of elements) {
      const style = getComputedStyle(element);
      const label = name(element);

      if (/^(auto|scroll)$/.test(style.overflowX) || /^(auto|scroll)$/.test(style.overflowY)) {
        out.add(`native scrolling (overflow ${style.overflowX}/${style.overflowY}): ${label}`);
      }
      if (element.scrollTop !== 0 || element.scrollLeft !== 0) {
        out.add(`scrolled natively (scrollTop ${element.scrollTop}, scrollLeft ${element.scrollLeft}): ${label}`);
      }
      const backdrop = style.backdropFilter || style.getPropertyValue("-webkit-backdrop-filter");
      if (backdrop && backdrop !== "none") out.add(`backdrop-filter ${backdrop}: ${label}`);
      if (/blur\(/.test(style.filter)) out.add(`blur filter ${style.filter}: ${label}`);

      checkMotion(style, label);
      for (const pseudo of ["::before", "::after"]) {
        const pseudoStyle = getComputedStyle(element, pseudo);
        if (pseudoStyle.content === "none" || pseudoStyle.content === "normal") continue;
        checkMotion(pseudoStyle, `${label}${pseudo}`);
        const pseudoBackdrop = pseudoStyle.backdropFilter;
        if (pseudoBackdrop && pseudoBackdrop !== "none") out.add(`backdrop-filter ${pseudoBackdrop}: ${label}${pseudo}`);
      }

      const tag = element.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") out.add(`form control <${tag.toLowerCase()}>: ${label}`);
      if (element.hasAttribute("contenteditable")) out.add(`contenteditable: ${label}`);
      if (element.hasAttribute("aria-modal")) out.add(`aria-modal: ${label}`);

      // Rendered text: an element that owns a non-empty text node and paints.
      let ownsText = false;
      for (const node of Array.from(element.childNodes)) {
        if (node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim().length > 0) {
          ownsText = true;
          break;
        }
      }
      if (ownsText && !(element instanceof SVGElement)) {
        const painted =
          element.getClientRects().length > 0 &&
          !element.closest("[hidden]") &&
          style.visibility !== "hidden" &&
          element.getBoundingClientRect().width > 1 &&
          element.getBoundingClientRect().height > 1;
        if (painted) {
          const size = Number.parseFloat(style.fontSize);
          if (size < floor - 0.05) {
            out.add(`text at ${(size / unit).toFixed(1)}u (${size.toFixed(1)}px, floor ${floor.toFixed(1)}px): ${label}`);
          }
        }
      }
    }

    for (const animation of document.getAnimations()) {
      const effect = animation.effect;
      if (!(effect instanceof KeyframeEffect) || !effect.target || !root.contains(effect.target)) continue;
      const label = `${name(effect.target)}${effect.pseudoElement ?? ""}`;
      const transition = (animation as Animation & { transitionProperty?: string }).transitionProperty;
      if (transition && !ALLOWED.has(transition)) out.add(`running transition on "${transition}": ${label}`);
      for (const frame of effect.getKeyframes()) {
        for (const key of Object.keys(frame)) {
          if (key === "offset" || key === "computedOffset" || key === "easing" || key === "composite") continue;
          if (!ALLOWED.has(key)) out.add(`running animation touches "${key}": ${label}`);
        }
      }
    }

    if (!opts.noRing) {
      const active = document.activeElement;
      if (!(active instanceof HTMLElement) || !active.matches("[data-cx-focus]") || !root.contains(active)) {
        out.add("nothing under .cx-root holds the ring");
      } else {
        const label = name(active);
        const rect = active.getBoundingClientRect();
        const safeX = (vw * safe) / 100;
        const safeY = (vh * safe) / 100;
        const box = `${Math.round(rect.left)},${Math.round(rect.top)} → ${Math.round(rect.right)},${Math.round(rect.bottom)}`;
        if (rect.width < 1 || rect.height < 1) out.add(`the focused element has no box: ${label}`);
        // Sideways the band is judged on the box as drawn, focus scale
        // included: content sits 20 units inside the band so a grown tile and
        // its caption are never cut by an overscanning set. Up and down a
        // tile grows into the screen's own space, so its resting box is used.
        const matrix = new DOMMatrixReadOnly(getComputedStyle(active).transform);
        const growX = (rect.width - rect.width / (Math.hypot(matrix.a, matrix.b) || 1)) / 2;
        const growY = (rect.height - rect.height / (Math.hypot(matrix.c, matrix.d) || 1)) / 2;
        const rest = { left: rect.left + growX, top: rect.top + growY, right: rect.right - growX, bottom: rect.bottom - growY };
        if (rect.left < -0.5 || rect.top < -0.5 || rect.right > vw + 0.5 || rect.bottom > vh + 0.5) {
          out.add(`the focused element leaves the viewport (${box}): ${label}`);
        } else if (rect.left < safeX - 1 || rest.top < safeY - 1 || rect.right > vw - safeX + 1 || rest.bottom > vh - safeY + 1) {
          out.add(`the focused element leaves the ${safe}% safe band (${box}, band ${Math.round(safeX)}×${Math.round(safeY)}): ${label}`);
        }
        const opacity = Number(getComputedStyle(active, "::after").opacity);
        if (opacity < 0.99) out.add(`the focus ring is not drawn (::after opacity ${opacity}): ${label}`);
        // Something that hides the focused element hides the ring with it.
        for (let node: HTMLElement | null = active; node && node !== root.parentElement; node = node.parentElement) {
          const nodeStyle = getComputedStyle(node);
          if (nodeStyle.visibility === "hidden" || nodeStyle.display === "none" || Number(nodeStyle.opacity) < 0.4) {
            out.add(`the focused element is hidden by ${name(node)}: ${label}`);
            break;
          }
        }
      }
    }

    return [...out].sort();
  }, options);
}

/** Asserts the whole contract and names the screen in the failure. */
export async function expectContract(page: Page, where: string, options: ContractOptions = {}): Promise<void> {
  await settle(page);
  const violations = await contractViolations(page, options);
  expect(violations, `${where}: ten-foot contract\n${violations.join("\n")}`).toEqual([]);
}

/** The cheap half of the contract, for a check after every single move. */
export async function ringViolations(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const root = document.querySelector<HTMLElement>(".cx-root");
    const active = document.activeElement;
    if (!root || !(active instanceof HTMLElement) || !active.matches("[data-cx-focus]") || !root.contains(active)) {
      return ["nothing under .cx-root holds the ring"];
    }
    const out: string[] = [];
    const rootStyle = getComputedStyle(root);
    const safe = Number.parseFloat(rootStyle.getPropertyValue("--cx-safe")) || 5;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const safeX = (vw * safe) / 100;
    const safeY = (vh * safe) / 100;
    const rect = active.getBoundingClientRect();
    const label = (active.getAttribute("data-testid") ?? active.getAttribute("aria-label") ?? active.textContent ?? active.className)
      .toString()
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 60);
    const box = `${Math.round(rect.left)},${Math.round(rect.top)} → ${Math.round(rect.right)},${Math.round(rect.bottom)}`;
    // Same rule as `contractViolations`: drawn box sideways, resting box up and down.
    const matrix = new DOMMatrixReadOnly(getComputedStyle(active).transform);
    const growX = (rect.width - rect.width / (Math.hypot(matrix.a, matrix.b) || 1)) / 2;
    const growY = (rect.height - rect.height / (Math.hypot(matrix.c, matrix.d) || 1)) / 2;
    const rest = { left: rect.left + growX, top: rect.top + growY, right: rect.right - growX, bottom: rect.bottom - growY };
    if (rect.left < -0.5 || rect.top < -0.5 || rect.right > vw + 0.5 || rect.bottom > vh + 0.5) {
      out.push(`"${label}" leaves the viewport (${box})`);
    } else if (rect.left < safeX - 1 || rest.top < safeY - 1 || rect.right > vw - safeX + 1 || rest.bottom > vh - safeY + 1) {
      out.push(`"${label}" leaves the ${safe}% safe band (${box})`);
    }
    const opacity = Number(getComputedStyle(active, "::after").opacity);
    if (opacity < 0.99) out.push(`"${label}" has no ring (::after opacity ${opacity})`);
    for (const element of [root, ...Array.from(root.querySelectorAll<HTMLElement>("*"))]) {
      if (element.scrollTop !== 0 || element.scrollLeft !== 0) {
        out.push(`${element.className || element.tagName} scrolled natively (${element.scrollLeft},${element.scrollTop})`);
      }
    }
    return out;
  });
}

export async function expectRing(page: Page, where: string): Promise<void> {
  await settle(page);
  const violations = await ringViolations(page);
  expect(violations, `${where}: ring\n${violations.join("\n")}`).toEqual([]);
}

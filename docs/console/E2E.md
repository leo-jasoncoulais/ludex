# Console end-to-end specs

The Console is tested the way it is used: with a controller. A fake standard
gamepad is installed before the bundle, `navigator.getGamepads()` returns it,
and the application's own polling loop decodes it with the real controller
profile. Nothing in the app is mocked to make a press land. Each spec also
checks the keyboard mirror (arrows, Enter, Escape, Tab) where it matters.

## What each file pins

| File | What it pins |
|---|---|
| `e2e/pad.ts` | The fake pad: 17 buttons, 4 axes, hot-plug, A/B swap, frame discipline. |
| `e2e/native.ts` | A small Tauri bridge for the device-only flows: installs, a seeded download queue, launch, settings, power. Answers are copies, like real IPC. |
| `e2e/tests/console-helpers.ts` | Boot, the seeded library (8 favourites, 20 shelf games), the ring, the legend, D-pad walks, the on-screen keyboard and the ten-foot contract. |
| `06-console-shell` | Boot on Home; LB/RB through the tabs, stopping at both ends; the top bar; every navigation replaces the URL under `#/console`; deep links and the legacy route; B returns to the exact tile; the power menu on Start; a confirmation opens on Cancel; a disabled action says why; Exit Console mode; the legend, surface by surface; the first press of every button acts and a held D-pad repeats; the keyboard mirror; hot-plug. |
| `07-console-gates` | Signed out: the pairing code and its approval from another device; the account form typed on the on-screen keyboard (shift, lock, symbols, delete, cancel, physical keys); first launch (scale and safe area); no server and Try again; setup pending; offline. |
| `08-console-home-library` | Home: the hero follows the ring, rails, the "more" tile; on a device, Play and the launch plate. Library: the grid walk, LT/RT paging, row-by-row Up, Filter & sort and its memory. Search typed on the pad, recents, a physical keyboard. Collections: create, fill, trim, rename, delete. Game page: sections on LB/RB, favourite on X; on a device, the install sheet, one `install_game`, uninstall behind a confirmation. |
| `09-console-activity-settings` | Downloads in a browser and on a device (pause, resume, reorder on LT/RT, options, cancel behind a confirmation, clear history). Notifications: real friend requests, the badge, mark as read, activity rows. Settings: every section and every row by pad; display scale and safe area persist; the button test; Home rails; language; sign out; exit. |
| `10-console-quality` | The ten-foot contract on every screen, sheet, dialog and gate at 1280×720 and 1920×1080, and at 720p with the compact and large scales and the widest safe area. |

The contract, from `expectContract` in the helpers, read from the rendered
DOM: the focused element has a box, a drawn ring, nothing on top of it, and
sits on screen and inside the chosen safe area; no text under the type floor;
no native scrolling and no scrolled element; no layout-property transition or
animation; no blur or backdrop filter; no form control, `contenteditable` or
`aria-modal` (the Console has its own keyboard and focus scopes).

## Run it

```bash
# Everything: builds the web UI and the server, starts the fixtures, runs every spec.
scripts/e2e.sh

# Reuse a server binary and an already built apps/web/dist.
LUDEX_E2E_BIN=target/debug/ludex-server LUDEX_E2E_SKIP_WEB_BUILD=1 scripts/e2e.sh

# One spec against a harness whose environment is exported
# (LUDEX_E2E_BASE_URL, LUDEX_E2E_TOKEN, LUDEX_E2E_GAMES_DIR, ...).
pnpm --filter @ludex/e2e exec playwright test tests/08-console-home-library.spec.ts
```

The suite runs with one worker: the specs share one server and its library.
Specs that change the account (language, preferences, collections,
notifications) put it back in `afterEach`, so a failed run does not poison the
next one. A failure leaves a screenshot and a trace in `e2e/test-results/`
(`pnpm e2e:report`).

## Write a spec

```ts
import { installFakePad } from "../pad";
import { bootConsole, expectLegend, expectSurface, walkTo } from "./console-helpers";

test("the library opens a game", async ({ page }) => {
  const pad = await bootConsole(page, "/library");     // pad installed, shell ready, ring on screen
  await walkTo(page, pad, page.locator("[data-game-id]").nth(3));
  await expectLegend(page, { a: "Details" });
  await pad.tap("a");
  await expectSurface(page, "game");
});
```

- Drive with the pad (`pad.tap`, `pad.hold`) and read what a player sees: the
  ring (`document.activeElement`, always a `[data-cx-focus]`), the legend
  (`[data-cx-legend]`) and the surface (`.cx-root[data-cx-surface]`, or
  `data-cx-gate` before sign-in).
- A press must land after the pad loop has polled at least one frame since the
  last mount; `pad.tap` does, a hand-rolled `evaluate` may not.
- Device-only behaviour goes through `installNativeBridge` and asserts the
  commands it recorded, each exactly once.
- A server search is fuzzy: select seeded games by title prefix, as the helpers do.

## Screenshots and the visual gate

`e2e/console-screenshots.mjs` renders the demo build (`VITE_USE_MOCKS=true`, no
server) and captures 28 views at 720p, 1080p and 4K, with a 5 % overscan crop of
each. It is driven by the same kind of fake pad, with motion off, a fixed clock
and the demo's install simulator stopped, so two runs give the same pixels.

```bash
node e2e/console-screenshots.mjs                    # build, capture, write the baselines and manifest.json
node e2e/console-screenshots.mjs --gate --only 720  # compare with the baselines (CI runs 720 and 1080)
LUDEX_VISUAL_UPDATE=1 node e2e/console-screenshots.mjs --gate   # re-approve after an intended change
```

`--skip-build` reuses `apps/web/dist`, which must then be a demo build;
`--views home,power` narrows a run; `--previews <dir>` also writes lossless
1080p frames. The baselines live in `docs/assets/screenshots/console/`; a failed
comparison leaves `<frame>.diff.png` and `<frame>.actual.png` in
`e2e/test-results/console-visual-gate/`. A capture also fails when the ring, the
top bar or the legend leaves the safe area, or when a page error is thrown.

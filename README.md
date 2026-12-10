# // DZGND / Ardia Switch

[![version](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2FDZGND-GH%2Falfred.dzgnd-ardia-switch%2Fmain%2FVERSION&label=version)](VERSION)
[![CI](https://github.com/DZGND-GH/alfred.dzgnd-ardia-switch/actions/workflows/ci.yml/badge.svg)](https://github.com/DZGND-GH/alfred.dzgnd-ardia-switch/actions/workflows/ci.yml)

**Version:** 1.4.2

Alfred workflow to search and switch between the tabs, pinned tabs, bookmarks and profiles of the Ardia browser — without leaving the keyboard.

## 1. PREREQUISITES

| Tool                                                    | Version       | Notes                                         |
| ------------------------------------------------------- | ------------- | --------------------------------------------- |
| macOS                                                   | —             | AppleScript / JXA (`osascript -l JavaScript`) |
| [Alfred](https://www.alfredapp.com/)                    | 5 + Powerpack | Workflow keywords, hotkeys and script filters |
| [Ardia](https://ardia.dev/)                             | —             | Target browser (`com.ardia.browser`)          |
| [Bun](https://bun.sh/) or [npm](https://www.npmjs.com/) | any recent    | Development only (fast-alfred)                |

Optional: granting **Accessibility** permission to Alfred/Terminal improves window labelling (on-screen order). Without it, the workflow falls back to Ardia's own window order — nothing else breaks.

## 2. INSTALLATION

This is an Alfred workflow, not a library: there is nothing to `bun install` or `npm install`.

1. Download `workflow/dzgnd-ardia-switch.alfredworkflow` from the repository (or build it, see §5).
2. Double-click the file: Alfred imports it.
3. Make sure the keywords `tabs`, `pins`, `bms`, `spaces` and `ardia` are not shadowed by another workflow.

## 3. CONFIGURATION

![Ardia Switch workflow in Alfred](dzgnd-ardia-switch.avif)

_The full Ardia Switch graph in Alfred. Node colours follow the legend below:_

- _**[Green]** User-facing actions (keywords, hotkeys, script filters): these are yours to customise._
- _**[Purple]** Developer commands used for debugging: do not edit._
- _**[Pink]** Scripts behind the workflow objects: do not edit._

### 3.1 Keywords and Hotkeys (Green)

Keyword workflows need no configuration. For optional hotkeys, use the suggested bindings below:

- Suggested hotkeys:
  - working everywhere:
    - <kbd>⌘</kbd><kbd>⌥</kbd><kbd>⇥</kbd> opens tab search;
    - <kbd>⌘</kbd><kbd>⌥</kbd><kbd>;</kbd> opens profile search;
  - scoped in Ardia (via related app):
    - <kbd>⌘</kbd><kbd>⌥</kbd><kbd>N</kbd> copies the active tab URL into a new Ardia Incognito window;
    - <kbd>⌘</kbd><kbd>⌥</kbd><kbd>⌃</kbd><kbd>N</kbd> reopens the URL in Incognito and then closes the original tab.
- Result modifier: <kbd>⌘</kbd><kbd>⇧</kbd><kbd>↩</kbd> copies the URL for tabs, pinned tabs, and bookmarks.
- When importing a new workflow, Alfred may clear hotkey assignments; assign the suggested combinations in the workflow configuration after import.
- Alfred indicates shared hotkeys but does not automatically disable one; resolve conflicts manually.

### 3.2 Script (Pink)

This workflow needs no script configuration, unless you know what you are doing. In each Script Filter, **"Alfred filters results" must stay unchecked** — the workflow filters its own results (accent-insensitive, multi-word).

## 4. USAGE / COMMANDS

| Keyword        | Description                                                          | <kbd>↩</kbd> Action                                           | <kbd>⌘</kbd><kbd>⇧</kbd><kbd>↩</kbd> |
| -------------- | -------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------ |
| `tabs`         | Open tabs across all Ardia windows (sleeping/hidden included)        | Focus the tab (switches profile/window if needed)             | Copy URL                             |
| `pins`         | Pinned tabs, grouped by window/profile, in sidebar order             | Focus the pinned tab                                          | Copy URL                             |
| `bms`          | All bookmarks, with their folder path                                | Open the bookmark                                             | Copy URL                             |
| `spaces`       | Profiles for every open non-incognito Ardia window; each result targets its window | Focus the profile in that window (creates a window if needed) | —                                    |
| `ardia doctor` | Print a plain-text diagnostic (run in Terminal)                      | —                                                             | —                                    |
| `ardia flush`  | Clear the `tabs` / `pins` / `window-labels` caches                   | —                                                             | —                                    |

Notes:

- Entering `tabs` with an empty query reloads the list; while typing, the cached list is reused (10 s TTL).
- If Ardia is not running, `tabs`, `pins` and `spaces` show a first row offering to launch it. `bms` reads bookmarks from disk and works without Ardia running.
- A leading `○` (hollow circle) before a tab title marks the tab as sleeping/inactive (source: `tab.sleeping ? '○ ' : ''`).
- `spaces` keeps its historical name for workflow compatibility; it switches **Ardia profiles**, not macOS Spaces.
- Incognito windows and their tabs are never listed: `tabs`, `pins` and `spaces` cover profile windows only.
- `pins` lists sidebar pinned tabs only; Top Apps tiles are not included.
- `bms` opens a bookmark through Ardia (`open -a`), so Ardia decides the destination — the front window, or its compact window (e.g. “Little Ardia”), depending on its settings.
- <kbd>⌘</kbd><kbd>⌥</kbd><kbd>N</kbd> opens the active tab URL in a new Incognito window and leaves the original open. <kbd>⌘</kbd><kbd>⌥</kbd><kbd>⌃</kbd><kbd>N</kbd> opens the URL in Incognito and closes the original tab after the new window is created. Both are no-ops when the active window is already Incognito; only HTTP, HTTPS, and file URLs are supported. The page's live state, cookies, and unsent form data are not copied.
- Tabs, pins and window labels are cached for 10 seconds in Alfred's cache folder (or a temp folder outside Alfred). Use `ardia flush` to clear.
- `ardia doctor` reports: Ardia running state, per-window active profile, on-screen window order (needs Accessibility), sidebar pinned tabs, top-app tile count, and the bookmark count.

## 5. CONTRIBUTION / DEVELOPMENT

### 5.1 How to contribute

…

### 5.2 Development workflow

#### 5.2.1 Repository layout

```
src/dzgnd-ardia.js          the single source (JXA, run via `osascript -l JavaScript`)
info.plist                  Alfred workflow definition (keywords, hotkeys, connections)
icon.png                    workflow icon (512×512, optimized — see below)
.fast-alfred.config.cjs     fast-alfred bundler options (treeShaking off — see below)
.github/workflows/          CI (build on push/PR) and release (on tag `v*`)
runtime/                    temporary pack staging at the repository root (created by pack, deleted by `bun run pack`)
                            — distinct from the persistent `runtime/` directory inside the .alfredworkflow (ships `runtime/dzgnd-ardia.js` and `runtime/assets/*`)
workflow/                   final artifact: dzgnd-ardia-switch.alfredworkflow (committed)
```

`src/dzgnd-ardia.js` is the JXA entry point run by `osascript -l JavaScript`; it talks to Ardia via its AppleScript dictionary and reads the listed state/cache files (`~/Library/Application Support/com.ardia.browser/`: `session.json`, `bookmarks-cache.json`, Chromium `Bookmarks` fallback, plus the cache folder).

#### 5.2.2 Dependencies

Node is not required for active workflow actions.

To modify the workflow source or rebuild it, install the dev dependencies:

```bash
bun install   # or: npm install
```

#### 5.2.3 Packaging and runtime

[`fast-alfred`](https://www.npmjs.com/package/fast-alfred) (devDependency) handles versioning and packaging:

```bash
bun run pack   # fast-alfred pack --target-version $(node -p "require('./package.json').version") --no-package-json
```

What `pack` does, in order:

1. `buildWorkflow()` — bundles `src/dzgnd-ardia.js` with esbuild into `runtime/dzgnd-ardia.js` (`treeShaking` is disabled in `.fast-alfred.config.cjs`: the source exports nothing, so tree-shaking would strip the whole script), then copies fast-alfred's runtime assets into `runtime/assets/`.
2. `updateWorkflowVersion()` — bumps `version` in `info.plist` (at the project root, where fast-alfred expects it).
3. `packWorkflow()` — zips `info.plist`, `icon.png`, `README.md`, `package.json` and `runtime/**` into `runtime/dzgnd-ardia-switch.alfredworkflow` (the archive name comes from `package.json`'s `name`).
4. The `pack` script moves the archive to `workflow/` and deletes the repository-root `runtime/` staging directory. The archive retains its own `runtime/` payload (`runtime/dzgnd-ardia.js`, `runtime/assets/*`).

The workflow name shown in Alfred comes from `info.plist` (`Ardia Switch`), not from `package.json` — the package name only drives the archive filename.

`fast-alfred` still packages `runtime/assets/run-node.sh`, `snooze.js`, and `workflow-update.js`, but they are currently unreferenced/inactive because the update helpers are not configured.

#### 5.2.4 Icon optimization

Icon: `icon.png` is a 512×512 PNG optimized with [sharp-cli](https://www.npmjs.com/package/sharp-cli) (devDependency, installed by `bun install` — no global install needed). Re-run after changing the source image:

```bash
bun run icon   # sharp resize 512 512, max PNG compression, in place
```

#### 5.2.5 Versioning

The target version is read from `package.json` — bump it there and in the three other version markers below, and keep the visible version label in this README in sync.

`--no-package-json` is required because fast-alfred expects a `package-lock.json` to bump the version, and this project uses Bun (`bun.lock`). The version is therefore kept in sync manually — bump it in **four** places before packing:

1. `VERSION` (JSON, read by the README badge),
2. `version` in `package.json`,
3. `version` in `info.plist`,
4. `const VERSION` in `src/dzgnd-ardia.js`.

#### 5.2.6 Included tools

Some tools are built in the main source script:

```bash
osascript -l JavaScript src/dzgnd-ardia.js doctor   # diagnostics
osascript -l JavaScript src/dzgnd-ardia.js flush    # clear caches
osascript -l JavaScript src/dzgnd-ardia.js tabs ""  # prints Alfred JSON
```

### 5.3 CI / CD

Two GitHub Actions workflows (Bun-based, no npm):

- **`.github/workflows/ci.yml`** — on every push to `main` and every pull request: installs with `bun install --frozen-lockfile`, runs `bun run pack`, and uploads `workflow/dzgnd-ardia-switch.alfredworkflow` as a build artifact (14 days retention).
- **`.github/workflows/release.yml`** — on every pushed tag matching `v*`, and also manually dispatchable with the required `tag` input: checks that the tag matches `package.json`, `info.plist` **and** `VERSION` (fails otherwise), packs the workflow, and creates a GitHub Release with `workflow/dzgnd-ardia-switch.alfredworkflow` attached (via `gh` and the built-in `GITHUB_TOKEN` — no extra secret to configure).

Release process:

```bash
# After the release commit is on main and CI passes:
git tag v1.4.0
git push gh-plugin v1.4.0
# GitHub Actions creates the release and attaches the .alfredworkflow
```

Note: the release is tag-driven, not semantic-release-driven — no conventional-commit requirement, no automatic version bump. The tag is the source of truth for the release; the consistency check in the workflow guards against drift.

## 6. LICENCE / CREDITS

[MIT Licence](LICENCE) / [DZGND.studio (Dareth NHANG)](https://dzgnd.studio)

Inspired by:

- QIanGua's [Arc Tabs and Spaces](https://github.com/QIanGua/Alfred-Workflow-for-Arc)
- Epilande's [Alfred Browser Tabs](https://github.com/epilande/alfred-browser-tabs).

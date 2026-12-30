# Development guide

This file is for people working **on** `openstation` — the plugin itself, not plugins that extend it. If you want to extend the shell, start with [`docs/getting-started.md`](./getting-started.md).

## Dev loop

```bash
nvm install                # or `fnm install`: the Node version CI uses, from .nvmrc
npm install                # one-time; needs Node 24.15+ and npm 11.10+ (devEngines refuses older)
npm run dev                # watch: rebuilds assets/js/desktop.js on save
npm run lint               # ESLint on every JavaScript, TypeScript and CSS file, our CI runs this
npm run lint:scripts       # ShellCheck and Ruff on every shell and Python file (requires Docker), our CI runs this
npm run typecheck          # the types in every TypeScript file, our CI runs this
npm run test:js            # Vitest — the full JS suite (jsdom)
npm run test:js:watch      # Vitest in watch mode
npm run build              # produces both assets/js/desktop{,.min}.js

# PHPStan runs on your own PHP, without Docker (run `composer install` first):
npm run typecheck:php      # types in the PHP code, our CI runs this

# PHPUnit and PHPCS run inside a dedicated wp-env instance (requires Docker):
npm run env:start:tests    # first run pulls WP + MariaDB images
npm run test:php:install   # composer install inside the tests instance (once)
npm run test:php           # the PHPUnit run itself
npm run test:php:multisite # same suite against a network install
npm run lint:php           # PHPCS as CI runs it: the plugin's code (errors only), then every PHP file
npm run lint:php:all       # PHPCS including advisory warnings
npm run lint:php:fix       # PHPCBF — applies every auto-fixable rule
npm run env:stop:tests     # when you're done

# Unused code (CI runs both):
npm run lint:unused        # knip — unused files, exports and types under src/ and apps/
npm run lint:css:unused    # class selectors in the app + runtime sheets nothing emits
```

One PHPUnit test reads build output rather than source: an app's client view is only reported when `assets/js/apps/<name>[.min].js` exists on disk, and that directory is gitignored. On a fresh clone run `npm run build` (or just `npm run build:apps`) once before `npm run test:php` — the assertion names the command if you forget.

PixiJS is not in git either: `npm run build` copies it from `node_modules` to `assets/vendor/pixi.min.js`, and the release zip gets that copy. A new `pixi.js` version in `package.json` therefore ships with the next release, and no CI check draws anything with it. Before you merge one, open an animated wallpaper, the Corkboard and Mio in a browser.

`npm run env:start` spins up a self-contained WordPress + MariaDB stack with this checkout bind-mounted as the plugin: the manual QA environment on `http://localhost:8890/wp-admin/` (`admin` / `password`). PHPUnit runs in a second, independent instance defined by `.wp-env.tests.json` (port `8891`), started with `npm run env:start:tests`; `npm run test:php:multisite` reuses that instance with `WP_MULTISITE=1`, so the same suite also runs against a network install (the test library reinstalls the database either way — the two runs never taint each other); the `test:php*` scripts target it via wp-env's `--config` flag, so QA state and test runs never share a database. See [Manual QA and per-worktree instances](#manual-qa-and-per-worktree-instances-wp-env) for how the mount works and how to run one instance per git worktree.

## Cloud containers (no wp-env)

wp-env does not start inside a Claude Code cloud container. Two things go wrong:

- It decides it is offline by resolving `WordPress.org` over DNS, and the container has no outside DNS, only an HTTPS proxy.
- It builds its own images at start-up, and their `apk` / `apt-get` steps cannot see that proxy.

`bin/cloud-test-env.sh` rebuilds, without it, the part of wp-env the suite depends on, so a run here matches CI:

- PHPUnit runs in the image CI's tests run in (`wordpress:cli-php8.3` by default), with the checkout mounted at `wp-content/plugins/desktop-mode` of a pinned WordPress core from wordpress.org;
- the core gets a `wp-config.php`, and the tests config is that file minus its `wp-settings.php` line, with wp-env's default constants overlaid by `.wp-env.tests.json` — the way wp-env writes both;
- the test library is the matching `wp-phpunit/wp-phpunit` from Packagist, which `tests/phpunit/bootstrap.php` already reads;
- MariaDB runs in a container, and Docker pulls go through `mirror.gcr.io` because Docker Hub rate-limits the shared egress;
- the test container shares the host network, so the few tests that call wordpress.org reach it through the egress proxy, as they reach it directly in CI.

It also installs Node 24 when the host's Node or npm is older than `devEngines` in `package.json` accepts, and builds the app client views when one is missing or their sources changed since the last build (CI builds them for the same reason). Every step checks first and redoes only what is stale (`npm ci` after a `package-lock.json` change, `composer install` after a `composer.lock` change), so it is safe as the environment's setup script and safe to run again, including after a branch switch. If a later session finds `dockerd` gone, running it again restarts it.

```bash
bin/cloud-test-env.sh                          # prepare only
bin/cloud-test-env.sh phpunit                  # prepare, then run the suite
bin/cloud-test-env.sh phpunit --filter Tests_OpenStation_NotesRest
WP_MULTISITE=1 bin/cloud-test-env.sh phpunit   # the multisite run
bin/cloud-test-env.sh lint                     # both PHPCS runs of the gate in CI (npm run lint:php)
bin/cloud-test-env.sh serve                    # also serves this checkout as a site on :8890 (admin / password), 4 PHP workers
```

The environment's network allowlist needs `wordpress.org`, `api.wordpress.org` and `downloads.wordpress.org`. `OPENSTATION_TESTS_WP_VERSION` picks the WordPress version, and core and test library always move together; the default is looked up on every run as the newest stable `wp-phpunit` release on Packagist, the latest core that has a test library. Pull requests run on the core that `.github/workflows/ci.yml` names, which can be older. `OPENSTATION_TESTS_PHP_VERSION=8.4` runs CI's other PHP row. `OPENSTATION_TESTS_DB_PORT` moves MariaDB off `3306` (a second checkout, or a port already taken) into a container of its own. The `serve` site listens on `127.0.0.1` only, with `WP_DEBUG` on and a well-known `admin` / `password` login: never forward its port.

A clean run here has no failures, single site and multisite: a failure is a failure, not the environment.

## Manual QA and per-worktree instances (wp-env)

### How the instance works

- The `"wp-content/plugins/desktop-mode": "."` mapping in `.wp-env.json` bind-mounts the directory you run `wp-env start` from straight into the container. PHP edits are live on the next request; JS changes appear after `npm run build`, because the site serves whatever is in `assets/js/` right now. The enqueued bundles' `?ver=` cache-buster is filemtime-based, so a normal browser reload picks up fresh builds.
- wp-env keys everything to the start directory plus the config file: it hashes them and gives each combination its own containers, database, and WordPress volume under `~/.wp-env/<hash>/`. Same directory + same config, same instance, every time. That's how `.wp-env.json` (QA) and `.wp-env.tests.json` (PHPUnit) run as two fully isolated stacks from one checkout.
- Ports: `8890` (QA instance, `.wp-env.json`), `8891` (tests instance, `.wp-env.tests.json`) and `8892` (the member instance of a local OpenStation network, `.wp-env.member.json`, see below). They are remapped from wp-env's defaults, so all of them can be up at the same time as a Core checkout's environment, which uses `8889`. `testsEnvironment: false` in the config files turns off the second environment that wp-env would otherwise start next to each one, a mode it has deprecated.
- `npm run test:php` neither starts nor stops the tests instance, on purpose: a start per run would slow down every `--filter` run, and a stop per run would throw the warm stack away. Start it once with `npm run env:start:tests`, and stop it with `npm run env:stop:tests` when you finish.
- `bin/sync-to-wp-develop.sh` does **not** feed this instance. It mirrors the tree into a wordpress-develop checkout, which is a different environment entirely. The wp-env instance always serves the start directory live through the mount; there is no copy step to forget.

### Testing several worktrees at once

Because the instance identity includes the start directory, every git worktree can run its own fully isolated stack in parallel. The only knob is ports, since each worktree inherits `8890`/`8891` from the tracked config files. `WP_ENV_PORT` applies to whichever instance the command starts:

```bash
cd <path-to-worktree>
npm install        # worktrees start bare
npm run build
WP_ENV_PORT=8894 npm run env:start          # QA instance
WP_ENV_PORT=8895 npm run env:start:tests    # PHPUnit instance (if needed)
```

`http://localhost:8894/wp-admin/` now serves that worktree's code while the main checkout's instance keeps serving `:8890`. Databases, uploads, and user state are all per-instance.

Notes:

- **Skipping the port override fails loudly, not subtly.** If another running instance already holds `8890`, Docker refuses to bind ("port is already allocated") and `wp-env start` aborts; nothing silently cross-connects to the other site. Instances only conflict while running, so a stopped main instance frees `8890` for a worktree.
- **Prefer override files for long-lived worktrees.** Drop `{ "port": 8894 }` in a git-ignored `.wp-env.override.json` (and `{ "port": 8895 }` in `.wp-env.tests.override.json` if you run PHPUnit there) and a plain `npm run env:start` / `env:start:tests` does the right thing from then on. The `WP_ENV_PORT` env var wins over the override file when both are set.
- **Run wp-env commands from the worktree's directory.** `env:start`, `env:stop`, `env:destroy`, their `:tests` variants, and `test:php` all resolve the instance from the current directory.
- **Cost.** Each instance is three containers (WordPress, CLI, database). `npm run env:stop` / `env:stop:tests` parks an instance and keeps its data; `npm run env:destroy` / `env:destroy:tests` deletes it.
- `npm run test:php` in a worktree runs inside that worktree's own tests instance, so PHPUnit is isolated per worktree too.

### A local OpenStation network (two instances)

[network.md](./network.md) pairs separate installs into one switcher. To try it on one machine, a third instance acts as the member:

```bash
npm run env:start          # the hub, :8890 (a multisite; pair from its network admin)
npm run env:start:member   # the member, :8892 (a single site, admin / password)
```

Inside a container `localhost` is the container itself, so both setup scripts drop `bin/wp-env-network-dev.sh`'s mu-plugin into their instance: it rewrites `localhost:<port>` onto `host.docker.internal` through the `openstation_network_request_url` filter, and plain HTTP is allowed because wp-env sets `WP_ENVIRONMENT_TYPE` to `local`. Then, in the hub's network shell, open **Network** and add `http://localhost:8892`; in the member's shell, open **Network** and join `http://localhost:8890`. Reload either shell and open Workspaces: the same row on both. `npm run env:stop:member` when done.

## Measuring boot cost

`bin/boot-cost.mjs` answers one question deterministically: what does the shell's boot document actually cost, and what changed between two builds. It logs into a local WordPress, fetches one document, then fetches every `<script src>` and `<link rel=stylesheet>` the **server** printed into it, and reports request count plus raw and gzipped bytes grouped by owner.

Measuring the server's output rather than the browser's behaviour is the whole point. DevTools' footer totals (`N requests / X MB transferred / Finish: Y`) move with cache state, with how long the tab sat there polling, and with how many windows you opened, so two recordings of the same build routinely disagree by more than the change being measured. Same code in, same numbers out.

It needs a running instance (see [Manual QA and per-worktree instances](#manual-qa-and-per-worktree-instances-wp-env)); it will not start one for you.

```bash
npm run perf:boot-cost -- --label trunk --out /tmp/trunk.json
npm run perf:boot-cost -- --diff /tmp/trunk.json /tmp/branch.json
```

Defaults are the QA instance (`http://localhost:8890`, `admin` / `password`) and the shell boot document (`/wp-admin/`, which redirects into the portal). `--base` points at another port, `--path` at another document, so `--path '/wp-admin/edit.php?openstation_chromeless=1'` measures what a page opened inside a window costs. `--out` writes the per-asset detail that `--diff` consumes, and `--diff` prints the delta table plus the list of files that left or joined the document.

### Comparing two branches

Use **one** instance and switch the code under it. The mount serves the start directory live, so a branch switch is enough for PHP. The bundles are build output, so build them again after each switch:

```bash
git switch trunk && npm run build
npm run perf:boot-cost -- --label trunk --out /tmp/trunk.json
git switch my-branch && npm run build
npm run perf:boot-cost -- --label my-branch --out /tmp/branch.json
npm run perf:boot-cost -- --diff /tmp/trunk.json /tmp/branch.json
```

Running two wp-env instances instead is the obvious alternative and it is a trap: each keeps its own database, so they disagree about active plugins, theme and content, and the gap between the two sites will swamp the gap between the two branches.

Four things that will bite you:

- **`SCRIPT_DEBUG` decides whether you are measuring production.** It is on by default in wp-env, which serves unminified core assets and unminified plugin bundles; numbers taken that way have the right shape but run roughly 3x the production figure. For a number destined for a PR description, `wp config set SCRIPT_DEBUG false --raw` inside the instance first and set it back afterwards. Turning it off also switches core to concatenated `load-scripts.php` bundles, so request counts change shape as well as size.
- **What else is active can change the answer completely.** `bin/setup-wp-env.sh` installs and activates Gutenberg on every fresh instance, and Gutenberg's Dashboard page (`build/pages/dashboard/page-wp-admin.php`) enqueues the entire editor package chain on the Dashboard screen. The shell boots from its own screen (`admin.php?page=openstation`, which `/wp-admin/` redirects to), so that chain no longer reaches the boot document — it reaches the Dashboard *window*, which is the point of the screen and the reason `--path '/wp-admin/'` measured with Gutenberg active is a stable number. The trap still applies to a window: work that defers part of a chain some other plugin enqueues on the same screen measures as approximately zero there. When a boot-cost change looks far smaller than expected, find out what else on the page enqueues the same handles before concluding the change did nothing.
- **Deferral moves cost, it does not delete it.** Do not open windows during a run. A deferral is supposed to make the boot document cheaper and the first open more expensive, so measure the two separately or the second effect hides the first.
- **Only compare like with like.** Absolute totals from a Gutenberg-active instance and a Gutenberg-inactive one are not comparable to each other. Only the trunk-versus-branch delta *within* one configuration means anything.

## What the linters read

A linter or a type checker reads every code file that somebody writes by hand. Each command starts from the whole repository and leaves things out by name, with the reason beside it, so a new file is covered without being listed anywhere.

| Command | Reads | Set up in |
|---|---|---|
| `npm run lint` | JavaScript, TypeScript and CSS, and the scripts and styles inside HTML files | `eslint.config.mjs` |
| `npm run typecheck` | The types in every TypeScript file | `tsconfig.json`, `tests/vitest/tsconfig.json` |
| `npm run lint:php` | PHP | `phpcs.xml.dist`, `phpcs-every-file.xml` |
| `npm run lint:scripts` | Shell and Python | `bin/lint-scripts.sh` |

- **JavaScript and TypeScript.** `src/` and `apps/` follow the house rules, formatting included. Tests, scripts and extensions get the recommended rules, which find mistakes and leave style alone. SOL (`extensions/desktop-mode-feed-buddy/`) and the Electron adapter keep their own ESLint rules and TypeScript projects, which CI runs too. A `.d.ts` file is only linted: TypeScript skips the types in it, because of `skipLibCheck`.
- **CSS.** The rules report properties and values that don't exist, a property set twice in one block, empty blocks and unknown at-rules. `var( --token, <literal> )` is checked with the literal in its place.
- **Shell and Python.** [ShellCheck](https://www.shellcheck.net/) and [Ruff](https://docs.astral.sh/ruff/) run from Docker images named by their digest, so you get the same result as CI. A script without an extension is found by its first line.

When a rule is wrong about a line, turn it off for that line and give the reason: `eslint-disable-next-line <rule> -- <reason>` in a JavaScript or CSS comment, `# shellcheck disable=<code> # <reason>` in shell, and `# noqa: <code> - <reason>` in Python. PHP is below.

## Coding standards (PHPCS)

`npm run lint:php` runs PHPCS twice. `phpcs.xml.dist` holds the plugin's own code to the coding standard, and the rest of this section is about it. `phpcs-every-file.xml` reads every PHP file, tests and extensions included, with only the rules that find mistakes. Nothing in there is about formatting or docblocks, and its warnings fail CI as well.

`phpcs.xml.dist` inherits the full `WordPress` standard. It scans **PHP only** — the `extensions` arg is load-bearing, because without it PHPCS applies its CSS and JS sniffs to `assets/`, walks ~70 minified bundles and exhausts a 1GB memory limit on any checkout where `npm run build` has run.

The ruleset separates two things that the standard reports identically:

- **Errors gate CI.** `npm run lint:php` runs `phpcs -n` and must exit clean. Anything that fails here is a defect or a deviation nobody has argued for yet.
- **Warnings are advisory.** `npm run lint:php:all` reports them and they show up in review, but they never fail a build. Each downgrade has its reasoning inline in `phpcs.xml.dist` — the short version:
  - **`WordPress.DB.DirectDatabaseQuery`.** The plugin owns eight custom tables (see the frozen-values section of `AGENTS.md`); `$wpdb` is the only way to reach them. The caching advice still matters for the aggregate stats under `includes/my-wordpress/`, which do read core tables, so the sniff reports rather than being excluded.
  - **`WordPress.DB.PreparedSQL.InterpolatedNotPrepared`.** Table names cannot be placeholders below WordPress 6.2, which introduced `%i`. The plugin supports 6.0, so custom-table queries interpolate `{$tables['…']}` and pass values through `prepare()`. Revisit if the minimum ever moves to 6.2.
  - **Docblock coverage.** 1186 of the 1248 functions under `includes/` carry one, so the standard matches the house style — the gap is a tail to close, not a convention to abandon. Holding CI red until it is closed would only teach everyone to ignore the job.

Before reaching for a `phpcs:ignore`, check that the finding is genuinely not a defect, and put the reason on the same line. Prefer a scoped `disable`/`enable` pair over a file-wide `disable`: the AJAX handlers in `apps/plugins/parts/ajax.php` verify their nonce inside a shared guard function, which the sniff cannot follow, but the exemption is scoped to the `$_POST` reads so a handler that forgets the guard still trips.

`npm run lint:php:fix` runs PHPCBF. It is safe on formatting but it has one known rough edge: its `Squiz.PHP.EmbeddedPhp` fix splits multi-line inline comments inside templates and leaves the continuation lines misaligned. Skim the diff for comments before committing.

Extensions under `extensions/` are left out of `phpcs.xml.dist`, because they ship as separate plugins with their own prefixes and text domains. The ones with a `phpcs.xml.dist` of their own are held to that one in CI.

### Unused code: two checks

ESLint catches an unused import or local inside a file. It cannot see an export nothing imports, a file nothing reaches, or a stylesheet rule nothing emits. Two scripts cover that, and CI fails on anything they report:

- **`npm run lint:unused`** runs [knip](https://knip.dev) with `knip.config.js`, which reads the list of bundles from `vite.config.js`. It reports files no bundle, app or test reaches, and exports and types nothing uses. Delete what it finds; Git keeps it if it is needed again. The names a folder's `index.ts` offers, and what `@openstation/app` exports, count as used. For the rare export something outside this repository needs, put `@public` in its docblock with the reason.
- **`npm run lint:css:unused`** (`bin/unused-css.sh`) searches the TypeScript and PHP that could emit it for every `.class` selector of the app sheets and the runtime sheet, and lists the ones it can't find; pass a sheet path to check one. The markup here is built in templates, so the CSS pruners that read HTML have nothing to look at. It only proves a miss: a longer class name hides a shorter one. Cells rendered inside `<os-table>`'s shadow root, for one, can never be reached by a document sheet.

PHP has no equivalent worth wiring: a WordPress plugin calls functions by string name from hooks, so the static tools (`psalm --find-unused-code`, PHPStan's unused rules) report every hook callback as dead. A grep for the function name is the reliable test.

### File length — a nudge, not a gate

Two twin rules keep an eye on file size, one per language, both **warnings by design**:

- **TypeScript**: `local-rules/os-file-length` (`eslint-local-rules/os-file-length.cjs`), shown by `npm run lint`.
- **PHP**: `OpenStation.Files.FileLength` (`tools/phpcs/OpenStation/`), hidden by the errors-only gate, shown by `npm run lint:php:all` and in editors.

Past 1,000 total lines a file gets one encouraging warning: split it along its natural seams and aim for modules of ~300–600 lines — small enough to hold in one head, one review and one test file. A long file is a smell, not a defect, which is why neither rule ever fails a build; the right moment to split is a judgement call. When the file is an App Framework app, the split recipe is documented: [`app-framework.md` → "Splitting a large app"](./app-framework.md#splitting-a-large-app).

## PHP types (PHPStan)

`npm run typecheck:php` does for PHP what `npm run typecheck` does for TypeScript. [PHPStan](https://phpstan.org/) reads the code and its docblocks without running them. CI fails on a function or method that does not exist, an argument of the wrong type, a docblock that contradicts the code, and a function that does not say the types of its parameters or of what it returns.

It runs on your own PHP and needs no Docker, only the Composer packages: run `composer install`, or use the `vendor/` that `npm run test:php:install` leaves. Extra arguments go to PHPStan, so `npm run typecheck:php -- includes/notes` checks one folder.

There are two runs behind the command:

- `tools/phpstan/framework.neon` covers the core of the [App Framework](./app-framework.md), which also has to work without WordPress. This run does not know WordPress, so it reports a WordPress function in there as one that does not exist.
- `phpstan.neon.dist` covers all the PHP we ship, the plugins under `extensions/` included, and checks the types. The file says why each setting is there.

When it reports an error:

1. **Fix the code or the docblock**, whichever is wrong. A docblock can be as exact as you need: `string|false`, `array<string, int>`, `array{id: int, name?: string}`. A function that returns nothing says `@return void`.
2. **When it does not know something from outside the plugin**, such as a class of another plugin or a constant that is set at runtime, declare what we use of it in `tools/phpstan/outside.stub` or `tools/phpstan/bootstrap.php`.
3. **When PHPStan is wrong**, say so on that line or the one above it, with the reason: `// @phpstan-ignore argument.type (why this is fine)`. Without a reason the check fails.

`phpstan-baseline.neon` lists the known errors, so that everything else can be held to the full check. A new error never goes in there: use the steps above. An entry that no longer matches fails the check, so an error you fix has to leave the file. `npm run typecheck:php -- --generate-baseline` writes the file again. Read its diff before you commit it: entries may only disappear and counts may only go down.

## Module layout

```
src/
├── public-api.ts            # Barrel: re-exports every plugin-author-facing
│                            #   type / enum / helper. New author-facing
│                            #   symbol? Add it here too.
├── desktop.ts               # Shell entry — boots the window manager,
│                            #   dock, widget layer, wallpaper layer, and
│                            #   exposes `window.wp.os`.
├── hooks.ts                 # @wordpress/hooks bridge + the typed HOOKS
│                            #   enum that names every event we fire.
├── types.ts                 # Window / session / config interfaces.
├── shared-store.ts          # Cross-bundle reactive state primitive
│                            #   (`wp.os.createSharedStore`).
├── tracked-fetch.ts         # Cross-bundle bridge to `wp.os.fetch`.
├── window/                  # Window class + its pointer / chrome / tabs
│                            #   / iframe-bridge / menu helpers.
├── window-manager/          # WindowManager + desktops + arrange + snap
│                            #   + overview helpers.
├── window-system/           # Lazy window-system bundle (entry + loader);
│                            #   `WindowManager.open()` awaits it before
│                            #   constructing any Window.
├── window-chrome/           # Window-chrome customization framework
│                            #   (themes, controls, slots).
├── shell-overlays/          # Lazy bundle for toasts, confirm dialogs,
│                            #   and context menus (entry + loader).
├── ui/components/           # The `<os-*>` kit. `entry.ts` + `loader.ts`
│                            #   also build it as a lazy bundle behind
│                            #   `wp.os.loadComponents()`, for plugins
│                            #   that can't import at build time.
├── commands/                # Command registration: server-sync, shell
│                            #   harvester, iframe bridge.
├── presence/                # Presence store (`wp.os.presence`).
├── pwa/                     # PWA: install, notify, service worker.
├── desktop-files/           # Files/folders on the wallpaper
│                            #   (`wp.os.files`), the Recycle Bin's drop
│                            #   targets and closed-tile art.
├── open-targets/            # Cross-bundle "open the app on X" hand-offs
│                            #   (params-based doors for `apps/`, e.g.
│                            #   `openUserEditWindow()`).
├── content-graph/           # Feature windows — one directory per
├── ai-assistant/            #   window, each compiled to its own lazy
│                            #   Vite bundle (see the `build:*` scripts
│                            #   in package.json). Whole windows built
│                            #   on the App Framework — Posts, Pages,
│                            #   Users, User Edit, Plugins, Comments,
│                            #   Trash, WP Explorer, Code Blue, Station
│                            #   Home, Preferences — live under `apps/`,
│                            #   not here.
├── wallpapers/              # Registry, layer, built-ins, types, vendor
│                            #   script loader.
├── widgets/                 # Registry, layer, picker, frame
│                            #   (movable/resizable chrome), state.
├── settings/                # OpenStation Preferences panel: state, sections,
│                            #   media REST client.
├── ui/
│   ├── core/                # The tagged-template renderer + base
│   │                        #   Component class + css` helper.
│   └── components/          # <os-*> web components (one folder per
│                            #   tag, each with .ts / .styles.ts / .test.ts).
├── modules/                 # Vendor-script registry (PixiJS today,
│                            #   more later). Used by canvas wallpapers.
├── plugins/                 # Built-in plugins that use the public API —
│                            #   animated-logo-wallpaper is the reference
│                            #   example for third-party authors.
├── dock.ts                  # The dock rail (icons, tooltips, submenu
│                            #   popover, instance rail; bottom by
│                            #   default, left/right per layout).
├── toast.ts                 # Toast queue (wraps <os-toast-container>).
├── utils.ts                 # urlMatchKey, deriveWindowId, sanitize*.
└── i18n.ts                  # Thin wrapper around window.wp.i18n.
```

The tree above is curated, not exhaustive — `src/` holds many more
single-purpose modules and feature directories (drag bridge, devtools,
pinned notes, …). Run `ls src/` for the full picture; the shipped
bundles (and the TS entry behind each) are the `build:*` scripts in
`package.json`, resolved via `OPENSTATION_TARGET` in `vite.config.js`.
App client views are the exception to that list: every
`apps/<dir>/<name>.os.ts` is discovered by `vite.config.js` as the target
`app:<name>` and built by `npm run build:apps` (part of `npm run build`; a shared element two apps mount, such as `<os-user-profile>`, is a fixed target of its own — `npm run build:user-profile`)
into `assets/js/apps/<name>[.min].js` — see
[`app-framework.md`](./app-framework.md#the-client-view--osts).

## Public vs internal

Anything **re-exported from `src/public-api.ts`** is public. We promise
backwards compatibility within a major version — renamed fields, tightened
types, and removed symbols need a deprecation path.

Anything **not** re-exported from `public-api.ts` is internal, even if
the file itself is tracked. In particular:

- `src/window/tabs.ts`, `menus.ts`, `pointer.ts`, `iframe-bridge.ts`,
  `dom.ts` — package-private helpers of the `Window` class.
- `src/window-manager/desktops.ts`, `arrange.ts`, `overview.ts`,
  `snap.ts`, `geometry.ts` — package-private helpers of the
  `WindowManager` class.
- `apps/os-settings/parts/*` — OpenStation Preferences internals (the app's pages).
- `src/widgets/frame.ts`, `state.ts` — widget-layer internals.

Class fields prefixed with `_` (e.g. `_externalTabs`, `_activeDesktopId`)
are package-internal. They're public in TypeScript so sibling helper
modules can reach them, but a plugin author touching them is knowingly
off-road.

When adding a new internal symbol, mark it with a JSDoc `@internal` tag
so editors and typedoc can hide it from completion lists:

```ts
/** @internal */
public _privateField: Map< string, unknown > = new Map();
```

## Adding a new hook

1. **Name it.** Convention: `os.<domain>.<event>` (JS) or
   `openstation_<domain>_<event>` (PHP). Add the constant to the `HOOKS`
   enum in `src/hooks.ts` with a JSDoc describing payload + timing.
2. **Fire it.** `doAction( HOOKS.NEW_THING, payload )` for actions or
   `applyFilters( HOOKS.NEW_THING, value, context )` for filters.
3. **Document it.** Add a row to `docs/javascript-reference.md` (JS
   hooks) or a full section to `docs/hooks-reference.md` (PHP hooks),
   with status label (Stable / Experimental / Planned).
4. **Test it.** At minimum, a Vitest assertion that the action fires
   with the expected payload — see `tests/vitest/window-lifecycle-hooks.test.ts`
   for patterns.
5. **Example it.** If the hook is non-trivial, add a recipe to
   `docs/examples/` (see `arrange-action.md`, `window-lifecycle.md` as
   templates).

## Adding a new public API method

Everything on `window.wp.os` lives in the `OpenStationPublicApi`
interface in `src/desktop.ts`. To add a method:

1. Add the field to the interface with a JSDoc.
2. Wire it up inside the `window.wp.os = { … }` assignment.
3. Re-export whatever types it uses from `src/public-api.ts`.
4. Document it in `docs/javascript-reference.md`.

## Coding conventions

- **TS**: strict mode, tabs, `snake_case` for PHP / `camelCase` for JS.
  Prefer `const` over `let`. No `any`; use `unknown` + type-narrow.
- **CSS**: custom properties for theming. BEM-ish
  `.os-{component}__{element}--{modifier}`.
- **PHP**: WordPress standards (tabs, Yoda conditions, `snake_case`),
  `defined( 'ABSPATH' ) || exit;` at the top of every file.
- **Comments**: the "why", not the "what". If a workaround exists for
  a browser quirk or a subtle invariant, note it inline. Otherwise
  let the code speak.

### Casts

TypeScript checks `x as T`: it refuses the cast when the two types have nothing in common. It cannot check `x as unknown as T`, `x as never` or `any`. After one of those, a renamed property or a wrong argument is an error that nobody sees until the code runs. `npm run lint` refuses all three in `src/` and `apps/`. Only `any` is refused in a test, because a test may hand over a fake.

What to write instead:

- **A global.** Read `window.something` directly. Our own globals are declared in a `declare global` block beside the code that owns them, and the ones from WordPress and the libraries in `src/page-globals.ts`. Whatever can be missing is optional.
- **A property of a component.** Every name in `static props` becomes a property at run time. A `declare name: string | null;` line gives it a type and adds no code.
- **Something that a type lacks.** `el as typeof el & { … }` keeps the type of `el` and adds to it.
- **Data from outside**, such as a message or an answer from the server. Take it as `unknown` and check what you read.

If none of them fits, give the reason on the line: `// eslint-disable-next-line local-rules/no-unchecked-cast -- <reason>`.

## i18n

Strings flow through three files per locale in `languages/`:

- `desktop-mode.pot` — extracted from PHP and TS sources. Regenerate
  with `npm run extract:i18n` (wraps `wp i18n make-pot` and then
  `msgmerge`-es the refreshed POT into every existing
  `desktop-mode-{locale}.po`).
- `desktop-mode-{locale}.po` / `.mo` — translator output, one pair per
  shipped locale.
- `desktop-mode-{locale}-{handle}.json` — JS translation bundles.
  WordPress's `wp_set_script_translations()` looks up these files by
  the script handle, NOT by source-file hash, because we pass a path
  argument from `includes/assets.php` (and, for an app's client view,
  from `includes/framework/wordpress.php` under the handle
  `openstation-app-<id>-client`). See `bin/build-i18n.sh` for the
  handle to source-prefix map — every `apps/<dir>/` has an entry.

### POT header fields

`Project-Id-Version` is derived by `make-pot` from the plugin header
in `desktop-mode.php` (Plugin Name plus Version). Nothing pins it in
the extraction script, and nothing should: pinning is how it goes
stale.

`Report-Msgid-Bugs-To` points translators at
`https://wordpress.org/support/plugin/desktop-mode`. That slug is the
published wp.org slug and is frozen, so it keeps reading
`desktop-mode` even though the plugin is now called OpenStation. See
AGENTS.md, "`desktop_mode_*` values are frozen".

The two-step pipeline is:

```bash
npm run extract:i18n   # source -> .pot, then msgmerge into every .po
# (translate the .po files)
npm run build:i18n     # .po -> per-handle JSON bundles
```

Re-run `extract:i18n` whenever a translatable string is added or
changed in PHP or TS source. Re-run `build:i18n` whenever a `.po`
file is updated. `build:i18n` invokes `wp i18n make-json
--extensions=ts` under the hood and merges the per-source JSONs into
one file per script handle.

`npm run i18n` is a convenience alias that runs both stages
back-to-back. Use it when you have just edited translatable strings
in source and want every artifact refreshed in one shot.

### Release-time refresh

`bin/release.sh` runs `npm run i18n` automatically as the first step
of a release (before `bump-version.sh`), so the version-bump commit
also carries the refreshed `.pot`, `.po`, and JSON bundles. The diff
prints to stdout — if the language-file changes look wrong, Ctrl-C
before the bump commits anything.

Pass `--skip-i18n` for hotfixes where you do not want translation-
file churn in the release commit:

```bash
./bin/release.sh 1.1.4 --skip-i18n
```

## GitHub Actions workflows

The workflows under `.github/workflows/` follow one set of rules, written for an attacker with no credential for the project who reaches CI through something it accepts from strangers: a pull request, a dependency, a third-party action. `workflow-security.yml` runs [zizmor](https://docs.zizmor.sh/) and [actionlint](https://github.com/rhysd/actionlint) (config: `.github/actionlint.yaml`) on every change under `.github/`, and catches most of them mechanically.

- **Pin every action to a full commit SHA** with the tag as a comment (`uses: actions/checkout@<sha> # v7.0.1`). Dependabot proposes the bumps, after a 7-day cooldown. A SHA pins that action's own files only, not the actions *it* calls, so check a composite action's `uses:` lines before adopting it.
- **Deny by default.** Each workflow declares `permissions: {}`, and each job grants the minimum, with a comment saying what each write is for.
- **Never put `${{ }}` inside `run:` or a `github-script` body** when the value is anything a user can set (titles, branch names, comments, dispatch inputs). Pass it through `env:` and read the variable. Write to `$GITHUB_ENV` / `$GITHUB_OUTPUT` only from trusted values.
- **`persist-credentials: false` on every checkout** whose later steps don't push.
- **Fork PRs never meet a credential.** `pull_request` jobs build with a read-only token; anything privileged (the Playground preview) runs as a separate `workflow_run` job that takes the PR's identity from the event payload, never from the artifact, and never executes the artifact. No workflow uses `pull_request_target`.
- **Builds that ship hold no publishing credential.** `release.yml` and `trunk-build.yml` build in a job with `contents: read`, no secrets and `cache-mode: none` (a release never restores the shared Actions cache), then publish from jobs that download the build's artifact, hold one credential each and run no project code. The SVN credentials are requested only by the `wordpress-org` environment job; see [`RELEASE.md`](./RELEASE.md#the-wordpressorg-deploy).
- **npm installs run no lifecycle scripts and adopt nothing brand new.** The root `.npmrc` sets `ignore-scripts=true` and `min-release-age=2`; `devEngines` requires npm 11.10+, below which `min-release-age` is silently ignored. `npm --prefix <dir>` reads `<dir>`'s config instead of the root `.npmrc`, so CI passes `--ignore-scripts` to those installs explicitly.
- **Pull requests run on fixed versions.** `ci.yml` names the versions of WordPress, MariaDB and Plugin Check at the top, and `.nvmrc` the one of Node, so a release somewhere else can't turn a pull request red. Every Monday the same checks run on trunk with the newest of all four (of Node, the newest that `package.json` allows). When that run passes, raise the fixed versions to match. When it fails, a new release broke something: fix that in its own pull request.
- **No `curl | bash`.** A tool fetched at build time is pinned to a version, verified against a checksum committed in the workflow, and run in a separate step (see the actionlint job).

A zizmor finding that has been reviewed and accepted is silenced on the line it points at, with a reason: `# zizmor: ignore[dangerous-triggers] reviewed: …`. The two that exist are `claude.yml`'s `issue_comment` and `pr-preview-publish.yml`'s `workflow_run`; each file's comments explain why it is safe.

## Docs → GitHub wiki

The repository's GitHub wiki is a **generated mirror of `docs/`** — never
edit it through the wiki UI; the next sync overwrites it. Doc changes go
through pull requests against `docs/` like any other change.

The pipeline is two pieces:

- `bin/build-wiki.mjs` flattens `docs/` into the wiki's flat page
  namespace: `docs/README.md` becomes `Home`, `docs/examples/README.md`
  becomes `Examples`, every example page gets an `example-` prefix (which
  is also what prevents basename collisions such as `desktop-host.md`
  existing in both directories), any other subdirectory maps to
  dash-joined page names (`docs/screenshots/native-workspaces/README.md`
  becomes `screenshots-native-workspaces`, listed under **More** in the
  sidebar), `docs/plans/` is excluded, and every non-markdown file
  (`docs/assets/`, screenshot folders, …) is copied verbatim at its
  docs-relative path so image links keep working. Relative `.md` links are
  rewritten to wiki page names (anchors preserved); links escaping `docs/`
  into the source tree become absolute GitHub `blob/trunk` URLs. It also
  generates the `_Sidebar.md` navigation and a `_Footer.md` provenance
  note. Unresolved relative links are printed as warnings — run
  `node bin/build-wiki.mjs /tmp/wiki-out` locally to preview a sync or
  check links. The only hard failure is two sources mapping to the same
  page name; `tests/vitest/build-wiki.test.ts` runs the script against the
  real `docs/` tree so a new folder cannot break the sync unnoticed.
  Mermaid fences render natively in the wiki; a chart that must look the
  same everywhere ships as an SVG under `docs/assets/`.
- `.github/workflows/wiki.yml` runs the script on every push to `trunk`
  that touches `docs/**` (plus `workflow_dispatch` for manual runs) and
  pushes the output to `<repo>.wiki.git` — a wiki is itself a git
  repository — using the workflow's `GITHUB_TOKEN`. Deletes and renames
  propagate; the sync is authoritative.

One-time prerequisite: GitHub only creates the wiki repository when a
first page is saved through the UI. If the sync job fails with "Could not
clone", enable the wiki, save any page (its content will be replaced), and
re-run the workflow.

## Testing branch builds on a live site (OpenStation Beta)

Any live site can run an unreleased build without touching FTP or wp-cli:
the **OpenStation Beta** companion plugin (`extensions/openstation-beta/`,
own zip attached to every GitHub release) installs the built
zip of any open PR, the trunk build, or the latest stable release over
the `desktop-mode` plugin in place. See
[`extensions/openstation-beta/README.md`](../extensions/openstation-beta/README.md) for how
it discovers builds (PR preview artifacts + `trunk-build.yml` on the
`ci-artifacts` release) and its guard rails.

It is a separate plugin on purpose — the GitHub-installer machinery
must never ship in the wp.org distribution, and the switcher has to
survive a branch build that breaks OpenStation itself. Package it
locally with `npm run package:beta`.

## Where things are tested

- **Vitest** — `tests/vitest/*.test.ts` + colocated
  `src/**/*.test.ts`. Runs in jsdom.
- **PHPUnit** — `tests/phpunit/tests/*.php`. Tagged `@group openstation`.
  Runs inside the dedicated wp-env tests instance (PHPUnit 9.6 +
  phpunit-polyfills). Configured in `.wp-env.tests.json` + `composer.json`.
- **E2E** — planned (Playwright). Nothing landed yet.

### Counted exceptions: the number only goes down

Some places still break a front-end rule of `AGENTS.md` that has a check. They are counted per file, so a new one fails and the old ones wait for whoever works on that file next:

- The lint rules `local-rules/os-no-raw-controls` and `local-rules/os-untrusted-html` count theirs in `eslint-suppressions.json`. When you fix one, lint fails until the count follows. `npm run lint -- --prune-suppressions` lowers it, and that change goes in the same commit.
- The stylesheet and wording guards in `tests/vitest/` keep a list in the test itself, with what each entry is for. Lower the number by hand.

A new exception to a lint rule is not added to the count: disable the rule on that line, with the reason. When a file moves, change its path in the list too.

## What breaks most often

- **Circular imports** between `src/window/` helpers — fine at runtime
  with function exports but TypeScript's module ordering can complain.
  Keep side-effect-free type exports separate from function exports.
- **jsdom gaps** — `scrollIntoView`, `CSSStyleSheet.replaceSync`,
  `ResizeObserver` need mocks. Check `tests/vitest/helpers/` before
  adding a fresh one.
- **Vite IIFE** means dynamic `import()` flattens into the main
  bundle. The module's code ships there, but it only runs when the
  `import()` is reached, so nothing else may count on what it sets up
  (a component it registers, a store it creates). Vendor scripts
  (PixiJS) ship separately and inject via `loadVendorScript` on first
  use. Don't code-split inside `src/`.

# OpenStation — agent + contributor guide

The imperative rules for working in this repo, plus the contributor-only gotchas that aren't obvious from reading the code. Public APIs and their contracts live in `docs/`; this file is the rulebook and cheatsheet for working *inside* the codebase.

Each heading is one rule: what to do first, then why. Keep it short enough to read while you work, and put the background on the `docs/` page for the subject.

## Hard rules

### Never hand-edit JS in `assets/js/`

**Edit the source, never the built file.** `assets/js/` is build output. The next `npm run build` overwrites a hand edit, and nothing type-checks it: a silent class of bug.

- **Sources** are under `src/` and, for what belongs to one app, under `apps/`. `vite.config.js` names the entry file of each bundle, and `package.json` has its `build:*` script. An app's client view, `apps/<dir>/<name>.os.ts`, builds to `assets/js/apps/` with `npm run build:apps`.
- **Only two scripts in `assets/js/` are hand-written**, and you edit them there: `admin-bar.js` and `media-library-enhanced.js`.

For any JS change:

1. Edit the source. (CSS is in `assets/css/` and is not built.)
2. Run `npm run build`, or the per-target script.
3. Run `npm run lint` (or `lint:fix`). It must pass on everything you touched.
4. Run `npm run test:js` and `npm run typecheck`. Both must stay green.

**Lint scope:** `npm run lint` reads every JavaScript, TypeScript and CSS file that is written by hand, and the code inside HTML files. `npm run lint:php` reads every PHP file, and `npm run lint:scripts` the shell and Python scripts. `npm run typecheck` reads every TypeScript file except in `packages/openstation-types`, SOL and the Electron adapter; the last two have a type check of their own, which CI runs. A new file is covered without being listed.

CI also fails on an export, a file or a CSS class that nothing uses: `npm run lint:unused` and `npm run lint:css:unused`.

### Write new code as focused modules, not as one growing file

**Aim for 300 to 600 lines a file.** Past 1,000 lines a file gets one lint warning (TypeScript: `local-rules/os-file-length`; PHP: `OpenStation.Files.FileLength`, which `npm run lint:php:all` shows). It is a warning by design, never a gate, so it only works if you honour it in new code. In `apps/my-wordpress/` and `apps/os-settings/`, a test does fail.

An app splits into a `parts/` directory: see ["Splitting a large app"](docs/app-framework.md#splitting-a-large-app). `apps/my-wordpress/` is the worked example.

### The palette lives in `variables.css` — one declaration, one owner

**To change how something looks, change a token's value in `assets/css/variables.css`.** Don't put a colour in a feature stylesheet: it is out of reach of the palette and of every desktop theme, Legacy included. The file's header names the [brand](https://nuriapenya.github.io/open-station-brand/) colours and what each one is for.

**Declare the palette on `body.os-active`, never on `:root`.** The file is a dependency of `chromeless.css`, so it also loads inside every iframe window, and that document is a real `wp-admin` page. On `:root` the palette would repaint WordPress's own buttons, links and focus rings there. An admin page in a window looks exactly as it does outside one. That is a promise, and `tests/vitest/brand-palette.test.ts` holds you to it.

**Read every token as `var( --token, <literal> )`, and never tidy the literal away.** The literal is the WordPress-admin value from before the brand. An iframe window renders on it, and so does the shell if the stylesheet fails to load. The Legacy theme was collected from it.

`tests/vitest/stylesheet-token-reachability.test.ts` fails when a stylesheet in `assets/css/`, `apps/` or `src/` writes a colour without reading a token, or reads a palette token without its literal. It lists the ones that may, with the reason. It does not read the extensions.

### After a palette change, try the hover and pressed states

**When you give a shared token a value, check that every state of the surfaces reading it still looks different.** A base and its hover state often read the same token in two different rules, and only their fallback literals set them apart. Once the token has a value, both resolve to it and the control stops reacting to the pointer. Give the second state a token of its own in `variables.css`, like `--os-ui-button-bg-hover`.

Look at the fills too: a chain can now end in a wash of 10% alpha.

### The accent marks state; it never decorates

**Don't read `--os-ui-accent` for a border, a counter, a ring or a button because it is the brand colour.** It marks **the thing you are on**: a checked control, the selected sidebar row's edge, the dock dividers, icons and illustrations. Worn on every surface, it would mark nothing.

- Show any other selection through contrast and depth: a lifted fill, a stronger border, inverted ink.
- Keep instruction UI neutral: a coachmark, a notice, an empty state.

**When a surface does need the accent, read it through a "how much" token** in `variables.css`, like `--os-ui-segmented-selected-accent`, `--os-ui-swatch-ring-width` or `--os-ai-accent`. The OpenStation palette answers `0%` or `0px`, Legacy answers the old look, and a theme can turn it back up. Add the token to the tables in `docs/desktop-themes.md`.

**Focus rings are the exception on every surface.** Focus does not dim and does not go neutral.

`tests/vitest/accent-reach.test.ts` holds the component kit to this: a style file that reads `--os-ui-accent*` needs a line there with the state it marks. For the features' stylesheets in `assets/css/`, `apps/` and `src/`, `stylesheet-token-reachability.test.ts` fails when a rule wears the accent and its selector names no state, icon or link. It goes by the name, so decoration on an `.is-…` class still passes.

### The holographic layer lives in `src/ui/holo.ts`

**Don't give a new surface the holographic mesh by default.** It is a moment, not a skin. Form controls wear the flat accent when they are on, and `<os-button variant="holo">` is the only button with the mesh. Reduced motion stops the tilt, never the fill. A stylesheet that reads a holographic token has to be on the list in `tests/vitest/stylesheet-token-reachability.test.ts`.

Read [`src/ui/AGENTS.md`](src/ui/AGENTS.md), which has the full rules and the traps, before changing anything under `src/ui/`.

### Never declare a themeable token on a component's `:host`

**In a `<os-*>` component, a default belongs in a `var()` fallback, never in a `--os-ui-*` declaration on the bare `:host` block**: that declaration beats the value inherited from the palette or a theme, so the token can no longer be set from outside. Read it into a private alias instead: `:host { --_bg: var( --os-ui-table-bg, var( --os-ui-surface, #fff ) ); }`. The reasoning and the two exceptions are in [`src/ui/AGENTS.md`](src/ui/AGENTS.md); `tests/vitest/component-token-reachability.test.ts` is the guard.

### The Legacy theme manifest is frozen data, not build output

**Never edit `assets/desktop-themes/legacy/theme.json`, and don't update it when a default changes.** The [Legacy desktop theme](docs/desktop-themes.md#the-legacy-theme--start-here) is a frozen snapshot: every design token at the value it resolved to before the brand. Someone wearing it asked for the old look and is entitled to keep it. A manifest that tracked the code would silently turn the theme back into a no-op every release.

Nothing generates the file (not the build, not CI, not a script), and nothing should. There is deliberately no tool that can rewrite it.

Two tests guard it. `tests/vitest/brand-palette.test.ts` fails when any value changes. `Tests_OpenStation_DesktopThemesLegacy` fails when a value stops satisfying the manifest's grammar, because a rejected token silently falls back to the built-in look. If you find yourself editing the JSON, a failing test asks: is this really what Legacy should say forever?

### `desktop_mode_*` values are frozen — the name/value mismatch is deliberate

**Never rename a value that reads `desktop_mode_*` or `desktop-mode`.** The plugin is **OpenStation** and its code is prefixed `openstation_` / `OPENSTATION_`, but these strings are already in live databases, file systems and URLs:

| Kind | Examples |
|---|---|
| Options, user/post meta, transients | `desktop_mode_os_settings`, `_desktop_mode_presence`, `desktop_mode_cg3_` |
| Custom tables | `{$wpdb->prefix}desktop_mode_file_placements` + 7 siblings |
| Upload directories | `uploads/desktop-mode-files`, `uploads/desktop-mode-themes` |
| Cron hooks | `desktop_mode_files_daily_prune`, `desktop_mode_ai_analyze_comment` |
| Post types, REST namespaces | `desktop_mode_chat`, `desktop-mode/v1` |
| Query vars | `desktop_mode_classic`, `desktop_mode_portal` (only an alias now, still frozen) |
| Window, desktop-icon and file-opener ids | `desktop-mode-recycle-bin`, `desktop-mode-link-opener` |
| Web-storage keys | `desktop-mode-widgets-geometry`, `desktop-mode-os-settings` |
| The wp.org slug, the main file, the text domain | `desktop-mode`, `desktop-mode.php` |

So `const OPENSTATION_PORTAL_FLAG = 'desktop_mode_portal';` is **correct**. It is not a half-finished rename, so don't finish it.

A rename migrates nothing. The code looks somewhere empty, and the user's icons, files, session or themes disappear while the data sits under the old name.

`tests/phpunit/tests/storedNames.php` and `tests/vitest/web-storage-keys.test.ts` compare every stored name in the code with `docs/data-model.md`, in both directions, and the ids of wallpapers, widgets and file openers that users have saved. When one fails, put the old name back or move the data in `includes/migrations.php`. Never only edit the page.

**A filter or action name that matches a stored key is not frozen: decouple it.** `openstation_desktop_themes` is the filter, `desktop_mode_desktop_themes` the option.

### Keep both copies of a shared list equal

**Change both sides in the same commit.** Neither side generates the other, and nothing on screen tells you that they differ.

| What | One side | The other side | Compared by |
|---|---|---|---|
| Shipped workspace templates | `openstation_workspace_presets()` | `builtInPresets()` in `src/workspaces/presets.ts` | `typescriptCopies.php` |
| Appearance a workspace may set | `OPENSTATION_WORKSPACE_APPEARANCE_KEYS` | `WORKSPACE_APPEARANCE_KEYS` in `src/workspaces/types.ts` | `typescriptCopies.php` |
| Icon slots of a desktop theme | `openstation_desktop_theme_icon_slots()` | `src/desktop-themes/slots.ts` | `desktopThemesManifest.php` |
| Fields of a title-bar button or window action | `App::normalise_control()` | `src/app-runtime/types.ts` | `typescriptCopies.php` |
| An element's natural event | the list in `docs/app-framework.md` | `DEFAULT_EVENTS` in `src/app-runtime/bindings.ts` | `app-runtime-props-and-events.test.ts` |

A template id that drifts turns a site's "drop the Commerce desk" filter into one that removes nothing. An appearance key on one side only is a setting a workspace can't paint, or one the server won't save.

**Give any other value that PHP and TypeScript both declare a row in `tests/phpunit/tests/typescriptCopies.php`.** Without it, nothing notices when only one side changes.

### A status is not a permission — gate every read on the object, its parent, and the password

**Never let a status column decide who may read.** `post_status = 'publish'` does not mean anyone may read the body, and `comment_approved = '1'` does not mean anyone may see the discussion. Every read path asks all four gates:

| Gate | Question it answers | Asked with |
|---|---|---|
| Status + capability | May this caller see that the object exists? | `current_user_can( 'read_post', $id )` |
| Post password | May this caller see the **body**? | `post_password_required( $post )` |
| Post type viewability | Does this type have a readable front end at all? | `is_post_type_viewable( $type )` |
| The parent | May this caller read the object this one hangs off? | the same four questions, on the parent |

**`read_post` alone is not a gate on a published post.** `map_meta_cap()` turns it into the type's `read` capability. On any type registered with `map_meta_cap` that is plain `read`, which every logged-in user holds. So it passes for a password-protected post, and for a published row of a plugin's internal type (an order, a submission log, a queue entry).

**When a rule here is unclear, do what Core's REST controller for that object does.** Go read it; don't reason from first principles.

#### Copy a helper that asks all four gates

**Three helpers already answer the whole question. Copy one rather than writing a fourth:**

- `openstation_ai_can_read_post()` and `openstation_ai_can_read_comment_parent()` (`includes/ai-copilot/search.php`) give search's answer. After the password, a publicly viewable post passes without asking `read_post`.
- `openstation_my_wordpress_can_read_comment_post()` (`includes/my-wordpress/comment-stats.php`) gives Core's answer for a single read. It keeps `read_post` as the floor for viewable types.

They mirror `WP_REST_Comments_Controller::check_read_post_permission()`.

#### The five follow-ons to the four gates

1. **Gate a child on its parent, and keep a thread inside that parent.** A comment carries its post's title, link and excerpt, and stays approved when the post goes private or back to draft. `comment_post_ID` and `comment_parent` are independent columns, so a thread can reach another post: scope it to the post you authorized, and test each member's own status. A comment's parent gets all four gates. An attachment's parent gets all but the password, as in Core, because the attachment's fields are not the parent's body (`desktop-mode/get-media`).
2. **Never authorize from model output.** Text someone else wrote can steer the model. Treat an id it names (`entity_id` in `/ai/search`) as an id from the internet, and check readability again when you load the object, even if a filtered tool result named it.
3. **`readonly` limits the damage; it is not an access gate.** Core serves a `readonly` + `show_in_rest` ability over plain `GET`, with only its `permission_callback` in front. Gate there: the REST `run` route, the agent runner and the Copilot loop all go through `WP_Ability::execute()`.
4. **Count only what the caller may read.** `found_posts`, `total` and per-status `counts` answer "does the hidden thing match?". Filter counts and items over the same set.
5. **Refuse a zero id before the fetch.** `get_post( 0 )` and `get_comment( 0 )` return the globals, so an orphaned comment, or a zero that matched a `\d+` route parameter, is judged on whatever another plugin left there.

#### Gate in the query only when the rule is the same for every caller

**When the answer depends on the caller, check each row after the query.** An Administrator reads private posts, and somebody who entered the password reads that post. Query vars can't say that. `total` then counts rows that the batch leaves out. Core makes the same trade, so document it on the surface instead of designing it away.

`has_password => false` is the same for every caller. `search_posts` puts it in the query, which keeps `items` and `total` honest in one move.

**Never cache a payload that depends on the caller under a key that doesn't.**

#### A route's permission callback is its module's gate

**Never gate a route with `is_user_logged_in()`.** A window gated at `edit_posts` whose REST route admits any logged-in user has no gate at all. Use the module's own filterable helper, like `openstation_my_wordpress_user_can_use()`, so a site that narrows the window narrows the data with it. `tests/phpunit/tests/securityCore.php` names the few routes that may let in someone without a role on the site, and fails when another one does.

**Put object-level checks in the callback, not in the permission callback, whenever code in the same process calls the callback directly.** That caller never runs the permission callback.

#### Before you write or widen a read path

**Work the [checklist](docs/agents-security.md#checklist-for-new-work) first**, for any read over posts, comments, terms or users: an ability, a REST route, an AI tool, an app action.

**Record the route's real gate in [`includes/rest/README.md`](includes/rest/README.md).** State the capability and the object-level checks. A row that only reads "logged-in" is a review flag, not a description.

**Make sure a test gives a Subscriber a restricted object.** `securityReadGates.php` in `tests/phpunit/tests/` asks every GET route, read-only ability and app as a visitor, a Subscriber and a Contributor, and fails when an answer carries a hidden object. It finds a new one by itself. A new kind of private object needs a line in its `hide_everything()`, and a read that it can't ask needs a test of its own, in the shape of `aiNativeSearch.php` or `myWordpressCommentStats.php`. `readGateVerification.php` checks the three helpers against Core.

### Untrusted text becomes HTML through one renderer

**Text someone else wrote (a note, a chat message, a model answer) reaches `innerHTML` only through `renderMarkdown()` (`src/markdown.ts`), or as `textContent`.** Never write a second renderer. When you change that renderer, keep its guarantees: escape the input first, treat any internal marker as text the user can type, check every value where it is written into the markup, and keep the output allowlist as the last step. The reasoning, the incident it came from, and the checklist are in [`docs/agents-security.md`](docs/agents-security.md#rendering-untrusted-text-as-html).

Lint (`local-rules/os-untrusted-html`) fails when text that may be somebody else's becomes HTML without `renderMarkdown()`, an escape or a sanitizer.

### Use `wp.os.fetch` (or `trackedFetch`), never raw `fetch()`

**Every HTTP call from the shell must route through the framework helper** so the request feeds the active window's loading spinner + the activity bus. Two equivalent entry points:

- **In-bundle** (any `src/**/*.ts` that ends up in any built bundle): `import { trackedFetch } from '<…>/tracked-fetch'`. The helper finds `wp.os.fetch` at runtime.
- **Plugin-side / external scripts**: `await window.wp.os.fetch( url, init, { source: 'my-plugin/foo' } )`.

Pass `windowId` to attribute the request to a specific native window (so its spinner shows). Pass `source` as a free-form tag (`'desktop-mode/files'`, `'desktop-mode/recycle-bin'`) for the activity bus + debug widgets. Pass `silent: true` for genuinely background pings the user didn't initiate (session save, badge polling).

ESLint enforces this — raw `fetch( … )` and `window.fetch( … )` calls fail lint with the message pointing at this helper. The only legitimate exceptions are documented inline with `// eslint-disable-next-line no-restricted-syntax -- <reason>`:

- The `trackedFetch` wrapper itself (the boot-time fallback before `wp.os` exists).
- The PWA service worker (`src/pwa/sw.ts` — different context, no `wp.os` global).
- Genuinely silent background pollers where attribution would mis-render as user activity (`src/devtools/index.ts`). A raw `fetch()` also skips the REST nonce, so a cookie-authenticated REST route answers it with 401: a background REST call is `trackedFetch( …, { silent: true } )`, which keeps it silent and still carries the nonce (the recycle-bin count refresh shipped the 401 for months).

### Use `wp.os.confirm` (or `osConfirm`), never `window.confirm`/`alert`/`prompt`

The framework ships a `<os-confirm-dialog>` component and a Promise-returning wrapper, `osConfirm( { title, message, confirmLabel, danger } )`, from `src/ui/components/os-confirm-dialog/os-confirm-dialog`.

External bundles call `window.wp.os.confirm(...)` (same shape). ESLint rejects `window.confirm`, `window.alert`, `window.prompt` — see the rule message for the suggested replacement (a toast, a `<os-confirm-dialog>`, or a custom modal built with `<os-text-field>`).

### Use `os-*` components, not raw HTML controls

**Default to the `<os-*>` web component for any UI element that has one.** They live in `src/ui/components/<name>/` and are tag-listed in `src/ui/components/index.ts`, that file is the index of what already exists. Pick from there before reaching for raw `<button>`, `<input>`, `<select>`, dialogs, menus, toasts, etc. The components carry the framework's keyboard-nav, focus-management, theming-token, and accessibility plumbing for free; raw HTML doesn't.

Concrete checklist when adding UI:

1. Look at `src/ui/components/index.ts`. If the component you need is there, use it.
2. If it isn't but the shape is generic (a kind of dialog, picker, menu, status indicator that any future feature could reuse), **build it as a new `<os-*>` component**, folder under `src/ui/components/<name>/` with `<name>.ts` (Web Component class), `<name>.styles.ts` (shadow-DOM CSS), and `<name>.test.ts`. Register it in `src/ui/components/index.ts`. Document it via the `static help` block on the class (universal convention across the kit).
3. Only fall back to bespoke DOM construction when the surface is feature-specific (a tile renderer that knows about placement metadata, a menu-flyout positioning rig).

Lint (`local-rules/os-no-raw-controls`) fails on a raw control in TypeScript outside `src/ui/`. File and hidden inputs pass. Nothing checks the PHP views.

The `<os-context-menu>` / `<os-context-menu-option>` and `<os-confirm-dialog>` pair are good examples, they replaced ~200 LOC of duplicated DOM construction across the wallpaper menu, the tile context menu, the create-folder dialog, and the recycle-bin/posts-window confirm prompts.

### No version-history annotations in docs or comments

**Document functionality, never when that functionality was added or changed.** No `@since X.Y.Z` docblock tags, no `Stable *(0.8.3)*` status stamps, no "(since 0.8.4)" / "as of 0.9.1" / "added in 0.8.0" / "fixed in 0.8.5" asides — in PHP, TS, or Markdown. Status labels stay (`Stable`, `Experimental`, `Beta`, `Planned`, `@deprecated`), but bare, with no version attached. Git history is the changelog; the docs and docblocks describe what the current release does.

The two deliberate exceptions:

- `docs/migration-*.md` — migration notes are version-anchored by design; they (and index entries pointing at them) keep their version references.
- Named refactors that a migration doc defines (e.g. "architecture-0.8.1") may be referenced by that name in file headers.

If a change is big enough that "when did this change?" matters to plugin authors, that's a breaking change: write a `docs/migration-*.md` note instead of an inline version stamp.

`tests/vitest/version-history.test.ts` fails when a comment or a doc dates something by one of our versions.

---

## Workflow

### Always run `npm run build` after all the changes

Uniform workflow across the repo. Once you're done with a batch of edits (don't bother running it between individual changes), run `npm run build` even if the batch was PHP-only, the build is a cheap correctness gate (it touches Vite + the vendor copy step) and keeps `assets/js/` in sync with `src/`. If you don't, the next person to run `npm run build` will see spurious diffs.

### Run `npm run lint:php` after touching PHP

`phpcs -n` (errors only) is a CI gate and is currently clean. The JS pipeline does not cover PHP, so nothing else catches a regression here. `npm run lint:php:fix` handles the formatting rules; `npm run lint:php:all` adds the ~800 advisory warnings, which are deliberate and are not something to drive to zero.

**Before silencing a finding, read `phpcs.xml.dist`** — the downgraded sniffs already carry their reasoning, and a new `phpcs:ignore` needs the same treatment: the reason on the same line, and a scoped `disable`/`enable` pair rather than a file-wide `disable`, so the next function that gets it wrong still trips. Full rationale in [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md#coding-standards-phpcs).

**Run `npm run typecheck:php` too.** It is PHPStan, runs on your own PHP without Docker, and gates CI. A new function says the types of its parameters and of what it returns. Never add to `phpstan-baseline.neon`: "PHP types (PHPStan)" in [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) says what to do with an error.

Two traps: the `<arg name="extensions" value="php"/>` in the ruleset is load-bearing — without it PHPCS walks the built bundles in `assets/js/` and OOMs. And PHPCBF's `Squiz.PHP.EmbeddedPhp` fix mangles multi-line inline comments inside templates, so skim the diff for comments after a fix run.

### Always branch + PR, never commit to trunk

Even small chores (typos, doc tweaks, one-line fixes) go on a feature branch. Open a PR for every change. Wait for the user's green light before running `gh pr create`; once given, run it yourself.

**Write the PR body from `.github/pull_request_template.md`.** Keep its four headings (What it does, Rationale, Implementation, Testing instructions) and follow the guidance in its comments, then delete the comments. A small change can drop a section it doesn't need; don't invent a new layout. Describe what the branch delivers now, not the steps it took to get there, and link the `docs/` page you updated when the change touches a public surface.

### Check a long-lived branch against the rules again

**Before you ask for review on a branch older than a day, read what trunk changed in the rules and the docs, and check the branch against it.** A merge brings in the code. It does not check your work against a rule that arrived with it.

```bash
git diff $( git merge-base HEAD origin/trunk )..origin/trunk -- '*AGENTS.md' .claude/skills docs/
```

Run it before you merge trunk in. The merge moves the starting point, and then the diff is empty.

### Use `bin/sync-to-wp-develop.sh` for local sync, not raw rsync

The script is the single source of truth for the include list and runs `npm run build` first. Only fall back to raw `rsync` for files that are genuinely outside the script's scope (and then question why they're outside it).

### Don't regenerate POT/PO/JSON in feature PRs

i18n re-extraction is a batched pre-translation step, not a per-PR chore. Don't run `npm run build:i18n` as part of a feature branch unless the PR is specifically a translation refresh; the noise dilutes the diff and creates churn with other in-flight branches.

### Add a test only when it would catch a real bug

**Not every change needs a test.** Every test runs on every PR push, and suite growth is the main reason CI keeps getting slower. Before adding one, ask: would it fail on a bug we'd otherwise ship? If not, leave it out.

- **Test behavior, not source text.** Reading a stylesheet, source file or doc from disk to assert a string is there is for the deliberate guards named in this file, not for pinning a change you just made.
- **Don't restate the implementation.** A test that mocks every collaborator and asserts the mocks were called proves nothing.
- **One case per distinct path.** Near-identical cases with different inputs add time, not coverage.
- **Extend an existing test file before creating a new one.** Vitest sets up jsdom and runs `tests/vitest/setup.ts` once per file, roughly half a second of worker time, so a new file with three tiny tests costs more than the tests themselves.
- **A regression test is for a bug that could plausibly come back**, not a one-off slip.

When a change breaks a test, don't just rewrite the assertion to match. Decide whether it caught a real regression or pinned an implementation detail, and delete or rewrite it in the second case.

### Software factory

**Run `/factory` only from the main checkout, never from a worktree, and never two at once.** Keep your own work in worktrees.

`/factory run` builds every open issue labeled `factory`, one PR per issue, and reviews every open PR labeled `factory`. The label is the go-ahead for the factory to push a branch and open a draft PR. When a maintainer has to decide, it adds `factory:needs-human`. [`docs/software-factory.md`](docs/software-factory.md) explains the stages, the scripts and the dashboard.

State is in `factory/jobs/` (gitignored), and only `factory/bin/job` writes it. The agents are in `.claude/agents/`, the orchestrator in `.claude/skills/factory/SKILL.md`.

#### Software factory: the gate

**Don't review a job before its gate passes, and don't approve it before its PR's CI is green.** The gate shows that the branch passes the repo's own checks and that the shell loads on a real site. What it runs is in ["`checks.sh` and `smoke.sh`"](docs/software-factory.md#checkssh-and-smokesh). To run it yourself, from the job's worktree:

```bash
FACTORY_PORT=<port> bash <repo>/factory/checks.sh
```

`FACTORY_CHECKS=fast` runs only the part that needs no Docker.

**In a fresh worktree, run `npm ci` and `composer install` first.** `checks.sh` does both when they are missing or stale.

A red check, in the gate or in CI, sends the job back to the builder as a failed round.

#### Software factory: the job's site

**Look at a job's change on the job's own site.** Job `n` has its site on `<port>` = `8900 + 10n` and PHPUnit on `<port>+1`. If the port already answers, that is this job's site: reuse it. If not, bring it up and turn the shell on for `admin`:

```bash
cd <worktree>
npm run build
WP_ENV_PORT=<port> npm run env:start
npx wp-env run cli wp user meta update admin desktop_mode_mode 1
```

Sign in at `http://localhost:<port>/wp-admin/` as `admin` / `password`.

**Leave it running** for the job's other agents and for the maintainer who reviews the PR. The factory destroys both stacks when the job is merged, rejected or abandoned.

**Compare with the trunk site on `8900`**, which every runtime review uses. `factory/trunk.sh` brings it up on the latest trunk at the start of a run, and `factory/seed.sh <job-id> <seed.php>` seeds a job's data on both sites.

---

## Process reminders

- **Read before speculating.** When asked how a mechanism works (refresh flow, hook order, bridge protocol), grep the code first. Hand-waving gets caught.
- **Don't implement architectural changes unilaterally.** PHP API additions, payload shape changes, and new registry-sync modules are all load-bearing for plugin authors. Propose, get the green light, then code.
- **Let the user test before committing.** Sync to local dev, wait for verification, then commit. Avoid the eager-push trail of partial fixes.
- **Plugin Check** runs in CI as the `plugin-check` job (runs `wp plugin check` inside its own wp-env — a dedicated `.wp-env.plugin-check.json` generated in `ci.yml` that mounts the built zip — under `--slug=desktop-mode` with nothing ignored, the run WordPress.org asks for, so a warning fails it as an error does; a finding with no fix takes a `phpcs:ignore` with its reason on the line, never a CLI flag; the `wordpress/plugin-check-action@v1` path was dropped because its zip source hangs `wp-env start` on GitHub runners, see the comment in `ci.yml`). For local runs: `npm run env:start` then `npm run check:plugin`. Don't add it to a pre-commit hook, it needs a live WP/WP-CLI and is too slow per-commit.

---

## Contributor gotchas

### Live-refresh on plugin install/activate — how it actually works

**Before touching this, read [`.claude/skills/live-refresh/SKILL.md`](.claude/skills/live-refresh/SKILL.md)**: how a refresh travels, how each registry syncs, and what still needs a reload. The rules that always apply:

- Extend the existing pattern (an `openstation_register_*` API, a `server*` payload key, a `src/*/server-sync.ts` module wired into `createApplyPayload()`); don't invent a different mechanism.
- A setting that gates a server-side registration must spend a menu refresh when it saves (`$os->refresh_menu()` or `spendMenuRefresh()`), as its own request, pinned with a test.
- The AI Copilot is only ever offered **read-only** abilities. That is a security boundary: a search turn can be driven by attacker-controlled content, so the model is never handed an ability that could change the site.

### The App Framework — `.os.php` windows have no JavaScript, on purpose

**Before touching `apps/`, `includes/framework/` or `src/app-runtime/`, read [`docs/app-framework.md`](docs/app-framework.md) and [`.claude/skills/app-framework/SKILL.md`](.claude/skills/app-framework/SKILL.md)** (the traps). The rules that always apply:

- An app is `.os.php` plus at most one `.os.ts`. Never put free-form JS in an app directory.
- `includes/framework/`, minus `wordpress.php` and `app/wordpress/`, must not call a WordPress function. Host facts go through the `$os` contracts, implemented for both hosts.
- The direct-access guard's shape and position in those files are load-bearing for Plugin Check. Never reword or move one.

### Event-driven framework

**When you're tempted to write "do X automatically when Y" in the framework, stop and turn it into a hook the app can subscribe to.** The app owns the policy. The framework is a **transport + state provider**: apps subscribe to OS events, query window state synchronously, and decide for themselves what to do. It must not render anything on a heuristic that doesn't hold for every app. Hiding the badge of a focused window suits an unread counter, and is wrong for a plugin whose badge counts failed deploys.

Three layers:

1. **State queries.** `windowManager.getById/isActive`, `presence.getStatus`, `createSharedStore`.
2. **Window lifecycle events.** Document CustomEvents (`os-window-*`) AND hook actions (`HOOKS.WINDOW_*`) for every transition: opened, reopened, focused, blurred, minimized, restored, maximized, unmaximized, fullscreen-entered/exited, closing, closed. Per-window facade: `wp.os.onWindow(id, handlers)`.
3. **Activity channels.** `wp.os.activity.publish/subscribe/filter` with channel naming `<plugin>/<event>`, peer-to-peer state-change broadcasts on the hook bus.

Canonical examples in-tree: `src/desktop-files/recycle-bin-icon-state.ts` (state-driven tile art) and `docs/examples/dock-badge.md` (badge counts). Full doc: `docs/event-driven-framework.md`.

### Presence — framework-level

**Read presence from `wp.os.presence.*` or `openstation_presence_*()`, not from a feature plugin (chat, collaboration, …).** Tracking it (`online | inactive | offline`) is the framework's job, in `includes/presence.php` and `src/presence/index.ts`, so it is there whichever plugins are installed.

Storage: `{$wpdb->prefix}openstation_presence`, one row per user with atomic timestamp merges. The legacy `_desktop_mode_presence` option is retained for recovery; see `docs/migration-presence-storage.md`. The WordPress Heartbeat handler in `includes/presence.php` records bumps at priority 5; the framework client (`src/presence/index.ts`) sends `openstation_presence_active: true` + `openstation_user_active: <bool>` on every tick and ingests the snapshot from the response.

Public surface, see `docs/javascript-reference.md` (`wp.os.presence`), `docs/hooks-reference.md` (filters / actions), and `docs/examples/presence.md` (recipe). Plugins with a faster delivery channel (an SSE stream, a WebSocket) can push updates straight into the framework store via `wp.os.presence.applyBatch()`.

### Cross-bundle state — `wp.os.createSharedStore`

**Route module-level state that more than one bundle reads through `createSharedStore`.** This is non-negotiable.

```ts
import { createSharedStore } from '../shared-store';

const store = createSharedStore< MyState >( 'my-plugin/state', () => initial() );
// `store.state` is identical across every bundle that calls
// createSharedStore with the same key.
```

Each feature compiles to its own Vite IIFE bundle, and a plugin brings its own. A module that two bundles import is compiled into both, so each has its own copy of a top-level `const state = …` or a singleton class. A change in one never reaches the other, and its subscribers never fire. The symptom: a lazy window keeps rendering its placeholder although the shell already set the value.

Plugins use `wp.os.createSharedStore`. See [`docs/javascript-reference.md`](docs/javascript-reference.md) and [`docs/examples/shared-store.md`](docs/examples/shared-store.md).

#### Import from the leaf module, not from another bundle's entry

**When you need one symbol of another feature, import it from the module that defines it.** A bundle's entry imports its whole feature as a side effect (poller, SSE, leader, heartbeat, …), and all of it lands in your bundle.

### A window's tabs and its menu's submenu are ONE list

**Whatever a menu offers, its window offers as a tab; whatever the window has as a tab, the menu offers as a row.** A user who learns one learns the other. When the two lists drift, the window feels like a different product from the dock that opened it.

**When a window replaces a menu, declare the list once, with `App::menu( $slug, $tabs, $gate )`, and render the window's strip from the `menuTabs` it hands the client view.** A second list in the view is how they drift. The framework does the rest for every such window (the dock's submenu, the URL of each row, the `tab` state), so don't wire any of it yourself. See [`menu()`](docs/app-framework.md#state-actions-views).

- `$tabs` is an ordered `id => label` map, or a callable when capabilities decide the list. The first tab is the tile's own label, not a second row.
- `$gate` is the per-user opt-in that chooses between this window and the classic screen. While it is off, the dock keeps wp-admin's own submenu, because the classic screen is what those rows open. When that setting changes, [spend a menu refresh](.claude/skills/live-refresh/SKILL.md#a-setting-that-gates-a-server-side-registration-must-spend-a-menu-refresh-when-it-saves).

#### Name the wp-admin page each tab replaces

**Write `'new' => array( 'label' => …, 'page' => 'post-new.php' )`, not only a label, when the tab replaces a page.** The shell then opens that URL in the window wherever it is reached: a link in another window, the admin bar's "+ New", a workspace's launch list. And the dock knows which of wp-admin's own rows to drop.

The dock keeps every row that no tab names, after the window's tabs, so a plugin's page under that menu stays reachable. Never drop the whole submenu.

**Leave a tab out of the map when it can't be opened cold**, like the Plugins file editor, which opens on a file you picked. Every tab in the map gets a row.

#### Open an admin screen as a tab, not as a second window

**Use `wp.os.embedAdminPage()` when a tab shows an admin screen instead of one of the app's own views.** A tab swaps the window's body, whatever the page behind it is made of.

### The work area — never size against `#os-area` directly

**Anything that places or frames content on the desktop reads the work area, not the desktop area.** The bottom dock pill floats OVER `#os-area`, so `desktopArea.clientHeight`, `parent.clientWidth / 2` and `getBoundingClientRect()` on the area all describe space the user cannot reach; every surface that guessed at the dock on its own (an 80px padding here, a 100px canvas margin there) was wrong in a different way, and the dock covered content and actions.

`src/work-area/index.ts` owns the one rectangle. It measures the area and every `.os-dock` in the shell body, works out which bands the chrome overlays (`compute.ts` has the rules: only overlap counts, a rail claims the edge nearest its centre), and publishes it as CSS custom properties on `#os-shell` (`--os-work-area-inset-{top,right,bottom,left}`, `--os-work-area-{width,height}`), a JS query (`workAreaRectOf( areaEl )` for a rect in the area's own coordinates, `workAreaInsetsOf( el )` for how far any element hangs outside it, `getWorkArea()` for the snapshot with both coordinate spaces), and change notifications (`subscribeWorkArea`, the `os.work-area.changed` action, the `os-work-area-changed` CustomEvent). Public surface: `wp.os.workArea`.

Place things by default with `workAreaRectOf( parent )` instead of `parent.clientWidth` / `clientHeight`; content framed inside its own box uses `workAreaInsetsOf( host )`. Don't special-case the admin bar or the side docks, and don't let a new floating affordance claim an inset without a conversation. Which surfaces use what, and how dynamic rails behave: [`src/work-area/AGENTS.md`](src/work-area/AGENTS.md).

`tests/vitest/work-area.test.ts` pins the rules; the `.os-area` padding, the `.os-icons` grid and the `.os-widgets` column read the same tokens in `assets/css/desktop.css`.

### Chromeless admin-bar suppression

**Keep both halves of the suppression in place:** `remove_action( 'in_admin_header', 'wp_admin_bar_render', 0 )` on `admin_init`, and the CSS rule that kills the reserved 32px. `is_admin_bar_showing()` short-circuits to `true` in admin context, so the `show_admin_bar` filter alone is NOT sufficient inside chromeless iframes.

### Running PHPUnit

**Start the tests instance, run the suite, and stop the instance before you report results.** Nothing stops it for you.

```bash
npm run env:start:tests   # idempotent; brings the PHPUnit wp-env instance up if needed
npm run test:php          # full suite
npm run test:php -- --filter='Tests_OpenStation_Render'   # one class
npm run test:php:multisite   # same suite as a network install (CI runs both; no extra containers)
npm run env:stop:tests    # before you report results
```

- **Keep the instance up while you iterate on a request, and stop it before you report**, even if you ran a single class. A restart costs a few seconds, so never leave it up "in case".
- **Never stop a `wp-env-<dir>-tests-<hash>` project whose `<dir>` is not your checkout.** Somebody else is using it.
- **Give a second checkout its own port** (`WP_ENV_PORT=8895`, or an override file) when it reports `port is already allocated`. Don't stop the other stack.
- **In a cloud container, use `bin/cloud-test-env.sh phpunit`**, because [wp-env does not start there](docs/DEVELOPMENT.md#cloud-containers-no-wp-env). Put `WP_MULTISITE=1` in front for the network run; `bin/cloud-test-env.sh lint` stands in for `lint:php`. It runs in CI's image and layout, so its failures are real.

`npm run env:start` is another instance, for manual QA only: port 8890, where the tests use 8891. More on both, and on one instance per worktree: [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md#manual-qa-and-per-worktree-instances-wp-env).

---

## Developer docs — read before, update after

`docs/` is the public contract with third-party plugin authors. Two rules, no exceptions:

1. **Before any task that touches a documented surface, read the relevant doc first.** It's the ground truth for what plugins depend on, reading it tells you whether a change is a bug fix, a backwards-compatible extension, or a breaking change that needs a different approach.
2. **Update the relevant doc in the same change.** A hook change without a doc update ships a lie. A new example code path without an example entry is invisible to the people who need it.

### Doc map

**Read the page before you touch what it covers, and update it in the same change.** The full index lives in [`docs/README.md`](docs/README.md).

#### Doc map: the contract with plugin authors

| Path | Read before / update when you change |
|---|---|
| `docs/getting-started.md` | The minimum-viable plugin skeleton, or a bootstrap hook name. |
| `docs/api-index.md` | Any public API (PHP, JS, or events). |
| `docs/hooks-reference.md` | An `apply_filters()` or `do_action()`: its name, signature, default or status. **The PHP hook contract.** |
| `docs/javascript-reference.md` | A CustomEvent, a bridge message, `wp.os.*`, a user meta key or a query flag. **The JS contract.** |
| `docs/examples/*.md` | The hook, API or component the example uses. **One example per surface.** |
| `docs/examples/README.md` | The set of examples, or the name of one. |
| `docs/migration-*.md` | Anything public, in a breaking way. Write the note in the same PR. |
| `docs/app-framework.md` | The `.os.php` format, `App::*`, `State`, the `$os` contracts, the view attributes, the dispatch payload or the client runtime. |
| `docs/native-windows-proposal.md` | The native-window API, the tab system or framework interop. |
| `docs/event-driven-framework.md` | The event bus, activity channels or window lifecycle events. |
| `docs/bridge-protocol.md` | The postMessage bridge, its lifecycle steps or its internal sniff points. |
| `docs/dock-customization.md` | Dock rendering, ordering or decoration hooks. |
| `docs/desktop-themes.md` | The theme manifest, the icon or texture slots, the value grammar or the fallbacks. |

#### Doc map: one part of the shell

| Path | Read before / update when you change |
|---|---|
| `docs/architecture.md` | A rendering path, persistence layer, REST route, payload shape or the build tooling. |
| `docs/data-model.md` | Any stored name: table, post type, meta key, option, transient, upload directory, cron hook. **The inventory of them all: a new one needs its row.** |
| `docs/agents-security.md` | **Any read path** over posts, comments, terms or users, a trigger intake, or a security boundary. |
| `includes/rest/README.md` | A REST route or its permission gate. |
| `docs/pwa.md` | Caching, the manifest, the service worker's scope or registration, `wp.os.notify` or `pwa.*`. |
| `docs/plugin-compat-layer.md` | A chromeless-CSS shim, offset neutralizer or dock-builder adaptation for a third-party plugin. |
| `docs/workspaces.md` | A workspace's profile, templates, matching rules, visibility, widgets, look or arrangement. **A workspace never writes to the user's settings.** |
| `docs/files-on-desktop.md` | Desktop files and folders, tile metadata or placement. |
| `docs/folder-sharing.md` | The folder-sharing API, its ACL model or its REST routes. |
| `docs/mio.md` | Mio's simulation, drawing, config keys, layer stacking or `wp.os.mio`. **Mio's default colours are the brand's, not taste.** |
| `docs/multisite.md` | Anything cross-site. **Nothing that leaves the current site can be a window.** |

#### Doc map: this repository

| Path | Read before / update when you change |
|---|---|
| `docs/README.md` | The docs index or the status legend. |
| `docs/DEVELOPMENT.md` | The local setup, build or test workflow. |
| `docs/RELEASE.md` | The release process. |

### Keep examples working, and document a new surface

- **Update the example in the same PR when the hook it uses changes.** Never leave a broken example.
- **Tell the user before you ship a backwards-incompatible change to a documented "Stable" signature.** It is a breaking change.
- **Give a new public API an example** under `docs/examples/`, indexed in `examples/README.md`.
- **Ask whether a whole new surface deserves its own `docs/*.md` page.** Default to an example unless the surface has meaningful architectural weight.

# OpenStation — agent + contributor guide

The imperative rules for working in this repo, plus the contributor-only gotchas that aren't obvious from reading the code. Public APIs and their contracts live in `docs/`; this file is the rulebook and cheatsheet for working *inside* the codebase.

## Hard rules

### Never hand-edit JS in `assets/js/`

**`assets/js/*.js` is build output. Treat it as if it were `dist/`.**

Every built JS bundle has a TypeScript source under `src/`. The active build targets (and their TS entries) are listed in `package.json` under the `build:*` scripts; `npm run build` runs them all. The actual entry file for each target is in `vite.config.js`, selected by the `OPENSTATION_TARGET` env var.

Two hand-written files are the exception and stay tracked in git: `assets/js/admin-bar.js` and `assets/js/media-library-enhanced.js` (see the re-includes in `.gitignore`) — edit those directly; everything else under `assets/js/` is build output.

App client views are the one family whose source is NOT under `src/`: `apps/<dir>/<name>.os.ts` builds to `assets/js/apps/<name>[.min].js` (`npm run build:apps`). That subdirectory is build output like the rest and is gitignored on its own line — `/assets/js/*.js` matches only the top level, which is how two built bundles once got committed. `bin/package.sh` splices the minified one into the release zip by walking `apps/*/*.os.ts`, because their vite `fileBase` is a template literal the script's `fileBase` sed cannot see.

Process for any JS change:

1. Edit only TS files under `src/` (and CSS under `assets/css/` if styling, that's not built).
2. Run `npm run build` (or the per-target script).
3. Run `npm run lint` (or `lint:fix`), must pass on EVERYTHING you touched.
4. Run `npm run test:js`, must stay green.
5. Run `npm run typecheck`, must stay green.

If you ever find yourself reaching for `assets/js/*.js` directly, stop and write the TS instead. Hand-edited JS is overwritten by the next `npm run build` and produces no TS-checked types, a silent class of bug.

**Lint scope:** `npm run lint` runs on `src/**/*.ts` and `apps/**/*.ts`. Test files under `tests/vitest/` aren't in the lint config (typescript-eslint project doesn't include them); rely on `npm run typecheck` + `npm run test:js` to catch issues there.

**File length:** past 1,000 lines a file gets ONE warning (TS: `local-rules/os-file-length`; PHP: the `OpenStation.Files.FileLength` sniff, visible via `lint:php:all`) asking for a split toward the 300–600-line comfort zone. Warnings by design — never a gate — but when writing NEW code, honour them: compose from focused modules instead of growing a monolith. For apps, the sanctioned split shape is a `parts/` directory (see `docs/app-framework.md`, "Splitting a large app"; `apps/my-wordpress/` is the worked example).

### The palette lives in `variables.css` — one declaration, one owner

The shell wears the [OpenStation brand](https://nuriapenya.github.io/open-station-brand/), and it wears it as **token declarations in `assets/css/variables.css` and nowhere else**. Void as the base, Obsidian for surfaces, Pulse and Nebula for identity moments, Sirius and Starlight for contrast, the Shade ramp for text hierarchy and lines.

**The palette is scoped to `body.os-active`, never `:root`.** `variables.css` is a dependency of `chromeless.css`, so it also loads inside every iframe window — a real `wp-admin` document. On `:root` the palette would repaint WordPress's own UI in there, and `--wp-admin-theme-color` alone would move Core's primary buttons, links and focus rings across every admin screen. Iframe documents carry `os-chromeless`, match nothing, and render on the fallback literals. **An admin page in a window looks exactly as it does outside one — that is a promise, and `tests/vitest/brand-palette.test.ts` holds you to it.**

Three rules follow from that, and all have tests:

1. **Restyling means changing a token's value in `variables.css`**, not adding a rule in a feature stylesheet. A colour declared next to the thing it paints is out of reach of the palette *and* of every desktop theme — including Legacy, the way back to the pre-brand look.
2. **Every consuming rule keeps reading `var( --token, <literal> )`**, and that literal stays the pre-brand WordPress-admin value. It is the floor if the stylesheet fails to load, and it is what the Legacy snapshot collected. Never "tidy" a fallback away.

**The failure mode to watch for after a palette change** is a chain that now means something else: a fill resolving to a 10%-alpha wash, or a base and its hover state — declared in two different rules, distinguished only by their fallback literals — collapsing onto the same value once the shared token is declared. `<os-button>`'s ghost/secondary hover did exactly that. When a surface stops reacting to the pointer, check whether both states resolve through the same palette token, and declare the second one.

### The accent marks state; it never decorates

`--os-ui-accent` is Pulse, and the default theme once wore it on almost every surface, so it stopped standing out. It now stays where it marks **the thing you are on**: a checked control, the selected sidebar row's edge, the dock dividers, icons and illustrations. Everywhere else, selection shows through contrast and depth — a lifted fill, a stronger border, inverted ink — and instruction UI (a coachmark, a notice, an empty state) is neutral. So a new surface does not read `--os-ui-accent` for a border, a counter, a ring or a button because "that is the brand colour"; the shell tour shipped a pulsing pink ring, a pink counter and a pink button on top of a dock that already uses the accent to say which window is in front, and the ring marked nothing.

When a surface genuinely needs the accent, it reads it through a literal "how much" token declared in `variables.css` — the pattern of `--os-ui-segmented-selected-accent`, `--os-ui-swatch-ring-width`, `--os-ai-accent`: the OpenStation palette answers `0%` or `0px`, Legacy answers the old look, and a theme can turn it back up. Document the token in the tables in `docs/desktop-themes.md`. Focus rings are the one exception on every surface: focus does not dim and does not go neutral.

`tests/vitest/accent-reach.test.ts` holds the component kit to this. A style file that reads `--os-ui-accent*` must be listed there with the state it marks; a new component that reaches for the accent fails until someone writes that line down. Feature stylesheets under `assets/css/` are not swept and follow the rule by review.

**Long-lived branches re-read this file.** The rule above landed the morning after the shell tour was branched, and the tour merged two weeks later, through three trunk merges, still wearing the look the rule had retired: a merge brings the code in, not the rules. Before asking for review on a branch older than a day, diff the rulebook and the docs against trunk and re-check the branch against anything new:

```bash
git diff $( git merge-base HEAD origin/trunk )..origin/trunk -- AGENTS.md docs/
```

### The holographic layer lives in `src/ui/holo.ts`

**"Holographic" is a moment, not a skin.** The mesh is reserved for hero surfaces (`<os-button variant="holo">`, nothing else by default); form controls wear the flat accent when they are on. Reduced motion stops the tilt, never the fill. The full rules and traps are in [`src/ui/AGENTS.md`](src/ui/AGENTS.md): read it before changing anything under `src/ui/`.

### Never declare a themeable token on a component's `:host`

**In a `<os-*>` component, a default belongs in a `var()` fallback, never in a `--os-ui-*` declaration on the bare `:host` block**: that declaration beats the value inherited from the palette or a theme, so the token can no longer be set from outside. Read it into a private alias instead: `:host { --_bg: var( --os-ui-table-bg, var( --os-ui-surface, #fff ) ); }`. The reasoning and the two exceptions are in [`src/ui/AGENTS.md`](src/ui/AGENTS.md); `tests/vitest/component-token-reachability.test.ts` is the guard.

### The Legacy theme manifest is frozen data, not build output

`assets/desktop-themes/legacy/theme.json` is a **frozen snapshot**: the built-in [Legacy desktop theme](docs/desktop-themes.md#the-legacy-theme--start-here), every design token at the value it resolved to before the brand. It was collected from the stylesheets once, by hand, and it is a plain data file from here on.

**Changing a default does NOT mean updating Legacy.** Someone wearing it asked for the old look and is entitled to keep it; a manifest that tracked the code would silently turn the theme back into a no-op every release. Nothing generates it — not the build, not CI, not a script — and nothing should. There is deliberately no tool that can rewrite it.

`Tests_OpenStation_DesktopThemesLegacy` is the guard: it pins the token count and a set of canonical values, and fails if any value stops satisfying the manifest's value grammar — otherwise a silent drop, since a rejected token just falls back to the built-in look. If you find yourself editing the JSON, that test failing is the question "is this really what Legacy should say forever?" being asked out loud.

### `desktop_mode_*` values are frozen — the name/value mismatch is deliberate

The plugin is **OpenStation**; its code is prefixed `openstation_` / `OPENSTATION_`. But a set of *values* still read `desktop_mode_*` or `desktop-mode`, and they are frozen:

| Kind | Examples |
|---|---|
| Options, user/post meta, transients | `desktop_mode_os_settings`, `_desktop_mode_presence`, `desktop_mode_cg3_` |
| Custom tables | `{$wpdb->prefix}desktop_mode_file_placements` + 7 siblings |
| Upload directories | `uploads/desktop-mode-files`, `uploads/desktop-mode-themes` |
| Cron hooks | `desktop_mode_files_daily_prune`, `desktop_mode_ai_analyze_comment` |
| Post types, REST namespaces | `desktop_mode_chat`, `desktop-mode/v1` |
| Query vars | `desktop_mode_portal`, `desktop_mode_classic` (`desktop_mode_portal` is now an alias — a URL carrying it redirects to the shell screen with that URL as `target` — still frozen) |
| Native-window / desktop-icon / file-opener ids | `desktop-mode-recycle-bin`, `wpdc-editor` |
| Web-storage keys | `desktop-mode-widgets-geometry`, `desktop-mode/files` |
| The wp.org slug, `desktop-mode.php`, the text domain | see [Workflow](#workflow) |

So `const OPENSTATION_PORTAL_FLAG = 'desktop_mode_portal';` is **correct**. It looks like a half-finished rename and it is not: these strings are already written into live databases, live filesystems and live URLs. Renaming one doesn't migrate anything — it silently points the code at somewhere empty, and the user's desktop icons, uploaded files, saved session or installed themes disappear while the data sits untouched under the old name.

Every such constant carries a docblock saying so. **If you are about to "finish" one of these renames, that docblock is the answer: don't.** A genuine rename needs a migration in `includes/migrations.php`, not a find-and-replace.

Note the tests cannot catch this class of mistake: PHPUnit builds fresh tables and fresh options every run, so a renamed table or option is invisible to it and only shows up as data loss on a real install.

The counterpart rule: a *filter or action* name that happens to match a stored key is **not** frozen — decouple it. `openstation_desktop_themes` (the filter) and `desktop_mode_desktop_themes` (the option) deliberately no longer share a string.

### A status is not a permission — gate every read on the object, its parent, and the password

Six shipped read paths disclosed content to any logged-in Subscriber, and every one made the same move: it read a **status column** as an authorization decision. `post_status = 'publish'` was taken to mean "anyone may read this body"; `comment_approved = '1'` was taken to mean "anyone may see this discussion". Neither is true. WordPress splits the decision across four independent gates, and a read path has to ask all four:

| Gate | Question it answers | Asked with |
|---|---|---|
| Status + capability | May this caller see that the object exists? | `current_user_can( 'read_post', $id )` |
| Post password | May this caller see the **body**? | `post_password_required( $post )` |
| Post type viewability | Does this type have a readable front end at all? | `is_post_type_viewable( $type )` |
| The parent | May this caller read the object this one hangs off? | the same four questions, on the parent |

**`read_post` alone is not a gate on a published post.** `map_meta_cap()` resolves `read_post` on any `publish`-status post to the type's `read` capability — plain `read` on every type registered with `map_meta_cap`, which every logged-in user holds. So a bare `read_post` check passes for a password-protected post (it is `publish`) and for a published row of a plugin's internal CPT (an order, a submission log, a queue entry). Both shipped: `desktop-mode/get-post` returned the raw sealed body, and the comment tools returned WooCommerce order notes.

Three helpers in-tree already answer the whole question — copy one rather than writing a fourth:

- `openstation_ai_can_read_post()` / `openstation_ai_can_read_comment_parent()` (`includes/ai-copilot/search.php`) — search's answer, short-circuiting on `is_post_publicly_viewable()`.
- `openstation_my_wordpress_can_read_comment_post()` (`includes/my-wordpress/comment-stats.php`) — Core's single-read answer, keeping `read_post` as the floor for viewable types.

Both mirror `WP_REST_Comments_Controller::check_read_post_permission()`. **When a rule here is unclear, the answer is whatever Core's REST controller for that object does** — go read it, don't reason from first principles.

Then five follow-ons, each of which shipped as its own leak:

1. **A child is gated on its parent, and a thread never leaves that parent.** A comment record carries the parent's title, permalink and excerpt, so "approved" hands out exactly what the post's own gate withholds — and an approved comment outlives its post being switched to private or back to draft. `comment_post_ID` and `comment_parent` are independent columns, so a readable comment can name a parent, or be named by a reply, stored against a post the caller cannot read: scope the thread to the post you authorized, and re-test each thread member's own status, because a member reached by id never passed a status-filtered query. The one exception is the password on an attachment's parent: `desktop-mode/get-media` asks the parent's status, capability and type viewability but not its password, because an attachment's own fields are not the parent's body and Core's attachment read does not ask it either. A comment's parent still gets all four.
2. **Model output is never an authorization input.** The `/ai/search` answer schema carries an `entity_id` and the user's query steers the model, so that id is attacker-controlled — a search turn can be driven by comment or post text someone else wrote. Hydration re-checks readability itself instead of trusting the id came out of a filtered tool result. Treat anything a model names as an id from the internet.
3. **`readonly` is a blast-radius limit, not an access gate.** A `readonly` + `show_in_rest` ability is dispatched by Core over plain `GET` behind the `read` capability, so every Subscriber holds the key; three of the six leaks were read-only abilities, and a fourth rode the Copilot's own search endpoint. Gate in the `permission_callback` — every dispatch path (the REST `run` route, the agent runner, the Copilot tool loop) converges on `WP_Ability::execute()`, so that one callback covers all three.
4. **Counters leak what the rows hide.** `found_posts`, `total`, and a per-status `counts` breakdown answer "does the hidden thing match?", an oracle for exactly the content the items list withheld. Filter the counts and the items over the same set.
5. **`get_post( 0 )` and `get_comment( 0 )` return the globals.** An orphaned comment, or a `\d+` route parameter that matched a zero, is otherwise authorized against whatever another plugin left in `$GLOBALS['post']`. Guard the zero explicitly, before the fetch.

**Where to gate.** In the query only when the rule is the same for every caller: `has_password => false` is, so `search_posts` filters there and keeps `items` and `total` honest in one move. Per-caller readability is not expressible as query vars — an Administrator reads private posts, a reader who entered a password reads that post — so it runs per row, after the query, and `total` then over-counts what the batch returns. That trade is Core's too. Document it on the surface instead of designing it away, and never cache a per-caller payload under a caller-independent key.

**A route's permission callback is the module's gate, never `is_user_logged_in()`.** A window gated at `edit_posts` whose REST route admits any logged-in user has no gate at all. `tests/phpunit/tests/securityCore.php` names the few routes that may let in someone without a role on the site, and fails when another one does. Route through the module's own filterable helper (`openstation_my_wordpress_user_can_use()` is the pattern) so a site that narrows the window narrows the data with it. Object-level checks still belong in the callback rather than the permission callback whenever an in-process caller invokes the callback directly.

Before writing any read path over posts, comments, terms or users, work the checklist in [`docs/agents-security.md`](docs/agents-security.md#checklist-for-new-work), and record the route's real gate in the table in [`includes/rest/README.md`](includes/rest/README.md) — a row that reads "logged-in" is a review flag, not a description. The guards are `tests/phpunit/tests/aiNativeSearch.php`, `agentsAbilities.php`, `myWordpressCommentStats.php` and `myWordpressTermStats.php`; a new read path gets a Subscriber-versus-restricted-object test in the same shape.

### Untrusted text becomes HTML through one renderer

**Text someone else wrote (a note, a chat message, a model answer) reaches `innerHTML` only through `renderMarkdown()` (`src/markdown.ts`), or as `textContent`.** Never write a second renderer. When you change that renderer, keep its guarantees: escape the input first, treat any internal marker as text the user can type, check every value where it is written into the markup, and keep the output allowlist as the last step. The reasoning, the incident it came from, and the checklist are in [`docs/agents-security.md`](docs/agents-security.md#rendering-untrusted-text-as-html).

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

The `<os-context-menu>` / `<os-context-menu-option>` and `<os-confirm-dialog>` pair are good examples, they replaced ~200 LOC of duplicated DOM construction across the wallpaper menu, the tile context menu, the create-folder dialog, and the recycle-bin/posts-window confirm prompts.

### No version-history annotations in docs or comments

**Document functionality, never when that functionality was added or changed.** No `@since X.Y.Z` docblock tags, no `Stable *(0.8.3)*` status stamps, no "(since 0.8.4)" / "as of 0.9.1" / "added in 0.8.0" / "fixed in 0.8.5" asides — in PHP, TS, or Markdown. Status labels stay (`Stable`, `Experimental`, `Beta`, `Planned`, `@deprecated`), but bare, with no version attached. Git history is the changelog; the docs and docblocks describe what the current release does.

The two deliberate exceptions:

- `docs/migration-*.md` — migration notes are version-anchored by design; they (and index entries pointing at them) keep their version references.
- Named refactors that a migration doc defines (e.g. "architecture-0.8.1") may be referenced by that name in file headers.

If a change is big enough that "when did this change?" matters to plugin authors, that's a breaking change: write a `docs/migration-*.md` note instead of an inline version stamp.

---

## Workflow

### Always run `npm run build` after all the changes

Uniform workflow across the repo. Once you're done with a batch of edits (don't bother running it between individual changes), run `npm run build` even if the batch was PHP-only, the build is a cheap correctness gate (it touches Vite + the vendor copy step) and keeps `assets/js/` in sync with `src/`. If you don't, the next person to run `npm run build` will see spurious diffs.

### Run `npm run lint:php` after touching PHP

`phpcs -n` (errors only) is a CI gate and is currently clean. The JS pipeline does not cover PHP, so nothing else catches a regression here. `npm run lint:php:fix` handles the formatting rules; `npm run lint:php:all` adds the ~800 advisory warnings, which are deliberate and are not something to drive to zero.

**Before silencing a finding, read `phpcs.xml.dist`** — the downgraded sniffs already carry their reasoning, and a new `phpcs:ignore` needs the same treatment: the reason on the same line, and a scoped `disable`/`enable` pair rather than a file-wide `disable`, so the next function that gets it wrong still trips. Full rationale in [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md#coding-standards-phpcs).

Two traps: the `<arg name="extensions" value="php"/>` in the ruleset is load-bearing — without it PHPCS walks the built bundles in `assets/js/` and OOMs. And PHPCBF's `Squiz.PHP.EmbeddedPhp` fix mangles multi-line inline comments inside templates, so skim the diff for comments after a fix run.

### Always branch + PR, never commit to trunk

Even small chores (typos, doc tweaks, one-line fixes) go on a feature branch. Open a PR for every change. Wait for the user's green light before running `gh pr create`; once given, run it yourself.

**Write the PR body from `.github/pull_request_template.md`.** Keep its four headings (What it does, Rationale, Implementation, Testing instructions) and follow the guidance in its comments, then delete the comments. A small change can drop a section it doesn't need; don't invent a new layout. Describe what the branch delivers now, not the steps it took to get there, and link the `docs/` page you updated when the change touches a public surface.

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

`/factory run` builds every open GitHub issue labeled `factory` through intake → spec → build → gate → review → approve, one PR per issue, and reviews every open PR labeled `factory` through triage → update → gate → review → report, posting once per round: an approval or a request for changes when the report is sure, a comment and the `factory:needs-human` label when a maintainer has to decide. [`docs/software-factory.md`](docs/software-factory.md) explains the pipeline, the stage machine and the scripts. State is in `factory/jobs/` (gitignored); `factory/bin/job` is its only writer. Checks: `factory/checks.sh`. Dashboard: `factory/bin/dashboard`, then open http://localhost:8000/dashboard.html; it also moves a waiting job to Done once its PR is merged or closed on GitHub. The agents live in `.claude/agents/`, the orchestrator in `.claude/skills/factory/SKILL.md`.

- **Run it only from the main checkout, never from a worktree, and never two at once.** Keep your own work in worktrees. The `factory` label is the go-ahead for the factory to push a branch and open a draft PR.
- **Fresh worktree setup**: `npm ci` and `composer install` (`checks.sh` does both when they're missing or stale).
- **The gate** (`FACTORY_PORT=<port> bash <repo>/factory/checks.sh` from the worktree) runs `npm run lint`, `typecheck`, `build`, `test:js` and host `phpcs`; then, in the job's own wp-env stacks, `test:php`, `test:php:multisite`, `lint:php`, and `factory/smoke.sh`, which loads the shell on the job's site in a headless browser and fails on a PHP error in `debug.log`, a JavaScript error, or a shell that never boots. `FACTORY_CHECKS=fast` runs only the host part. **CI is a step too**: while the reviewers read, `factory/bin/job ci` waits (up to 45 minutes) for the PR's checks on the round's commit, Plugin Check among them; a red check sends the job back to the builder as a failed round, and no job is approved on anything but green.
- **Job n's ports**: its site on `<port>` = `8900 + 10n`, PHPUnit on `<port>+1`. The shared **trunk site**, the latest trunk that every runtime review compares against, is on `8900`: `factory/trunk.sh` brings it up at the start of a run, and `factory/seed.sh <job-id> <seed.php>` seeds a job's data on both sites. Every stack is keyed to the job's worktree, so none touches `:8890`/`:8891`.
- **The job's site** is that worktree's wp-env QA instance: `cd <worktree> && npm run build && WP_ENV_PORT=<port> npm run env:start`, then `http://localhost:<port>/wp-admin/` as `admin` / `password`. Turn the shell on for that user with `cd <worktree> && npx wp-env run cli wp user meta update admin desktop_mode_mode 1`. If the port already answers, that is this job's site: reuse it. Leave it running for the job's other agents and for the maintainer reviewing the PR; the factory destroys both stacks when the job is merged, rejected (you told the factory to drop it) or abandoned (its PR closed unmerged, its issue closed, or its `factory` label removed).

---

## Process reminders

- **Read before speculating.** When asked how a mechanism works (refresh flow, hook order, bridge protocol), grep the code first. Hand-waving gets caught.
- **Don't implement architectural changes unilaterally.** PHP API additions, payload shape changes, and new registry-sync modules are all load-bearing for plugin authors. Propose, get the green light, then code.
- **A value that PHP and TypeScript both declare gets a row in `tests/phpunit/tests/typescriptCopies.php`.** Nothing else notices when only one side changes.
- **Let the user test before committing.** Sync to local dev, wait for verification, then commit. Avoid the eager-push trail of partial fixes.
- **Plugin Check** runs in CI as the `plugin-check` job (runs `wp plugin check` inside its own wp-env — a dedicated `.wp-env.plugin-check.json` generated in `ci.yml` that mounts the built zip — under `--slug=desktop-mode` with nothing ignored, the run WordPress.org asks for, so a warning fails it as an error does; a finding with no fix takes a `phpcs:ignore` with its reason on the line, never a CLI flag; the `wordpress/plugin-check-action@v1` path was dropped because its zip source hangs `wp-env start` on GitHub runners, see the comment in `ci.yml`). For local runs: `npm run env:start` then `npm run check:plugin`. Don't add it to a pre-commit hook, it needs a live WP/WP-CLI and is too slow per-commit.

---

## Contributor gotchas

### Live-refresh on plugin install/activate — how it actually works

**Before touching this, read [`.claude/skills/live-refresh/SKILL.md`](.claude/skills/live-refresh/SKILL.md)**: the payload shape, how each registry syncs, and the known gaps. The rules that always apply:

- Extend the existing pattern (an `openstation_register_*` API, a `server*` payload key, a `src/*/server-sync.ts` module wired into `createApplyPayload()`); don't invent a different mechanism.
- A setting that gates a server-side registration must spend a menu refresh when it saves (`$os->refresh_menu()` or `spendMenuRefresh()`), as its own request, pinned with a test.
- The AI Copilot is only ever offered **read-only** abilities. That is a security boundary: a search turn can be driven by attacker-controlled content, so the model is never handed an ability that could change the site.

### The App Framework — `.os.php` windows have no JavaScript, on purpose

**Before touching `apps/`, `includes/framework/` or `src/app-runtime/`, read [`docs/app-framework.md`](docs/app-framework.md) and [`.claude/skills/app-framework/SKILL.md`](.claude/skills/app-framework/SKILL.md)** (the traps). The rules that always apply:

- An app is `.os.php` plus at most one `.os.ts`; free-form JS in an app directory fails the suite.
- `includes/framework/`, minus `wordpress.php` and `app/wordpress/`, must not call a WordPress function. Host facts go through the `$os` contracts, implemented for both hosts.
- The direct-access guard's shape and position in those files are load-bearing for Plugin Check. Never reword or move one.

### Event-driven framework

The framework is a **transport + state provider**, not a UX policy maker. Apps subscribe to OS events, query window state synchronously, decide for themselves what to do. The framework MUST NOT auto-render based on heuristics it can't generalize across all apps. We learned this when the Dock briefly auto-suppressed badges while their window was focused, convenient for an unread-counter pattern, wrong for any plugin whose badge meant something else (deploy failures, queued items, etc.).

Three layers:

1. **State queries.** `windowManager.getById/isActive`, `presence.getStatus`, `createSharedStore`.
2. **Window lifecycle events.** Document CustomEvents (`os-window-*`) AND hook actions (`HOOKS.WINDOW_*`) for every transition: opened, reopened, focused, blurred, minimized, restored, maximized, unmaximized, fullscreen-entered/exited, closing, closed. Per-window facade: `wp.os.onWindow(id, handlers)`.
3. **Activity channels.** `wp.os.activity.publish/subscribe/filter` with channel naming `<plugin>/<event>`, peer-to-peer state-change broadcasts on the hook bus.

When you're tempted to add a heuristic inside the framework, "do X automatically when Y", stop and turn it into a hook the app can subscribe to. App owns the policy.

Canonical examples in-tree: `src/desktop-files/recycle-bin-icon-state.ts` (state-driven tile art) and `docs/examples/dock-badge.md` (badge counts). Full doc: `docs/event-driven-framework.md`.

### Presence — framework-level

Presence tracking (`online | inactive | offline`) lives in `includes/presence.php` and `src/presence/index.ts`. Any plugin can read `wp.os.presence.*` or `openstation_presence_*()` without depending on a particular feature plugin being installed (chat, collaboration, …).

Storage: `{$wpdb->prefix}openstation_presence`, one row per user with atomic timestamp merges. The legacy `_desktop_mode_presence` option is retained for recovery; see `docs/migration-presence-storage.md`. The WordPress Heartbeat handler in `includes/presence.php` records bumps at priority 5; the framework client (`src/presence/index.ts`) sends `openstation_presence_active: true` + `openstation_user_active: <bool>` on every tick and ingests the snapshot from the response.

Public surface, see `docs/javascript-reference.md` (`wp.os.presence`), `docs/hooks-reference.md` (filters / actions), and `docs/examples/presence.md` (recipe). Plugins with a faster delivery channel (an SSE stream, a WebSocket) can push updates straight into the framework store via `wp.os.presence.applyBatch()`.

### Cross-bundle state — `wp.os.createSharedStore`

Each OpenStation feature compiles to its own Vite IIFE bundle (one per `build:*` script in `package.json`, plus any third-party plugin bundles). Module-level state (a top-level `const state = ...` or `class Foo { …singleton… }`) defined in one bundle is **invisible** to another bundle even when both `import './state'` from the same source, each bundle has its own compiled copy. Mutations don't propagate; subscribers don't fire.

**This was the bug that ate days of debugging on a multi-bundle feature.** Symptom: an always-on shell bundle called a setter that mutated module-level state; a lazy window-bundle read the same state, found the initial value, and rendered the placeholder, because the two bundles each had their own copy of the state module. The fix that's now standard:

```ts
import { createSharedStore } from '../shared-store';

const store = createSharedStore< MyState >( 'my-plugin/state', () => initial() );
// `store.state` is identical across every bundle that calls
// createSharedStore with the same key.
```

The primitive is also exposed on the public API as `wp.os.createSharedStore`. See [`docs/javascript-reference.md`](docs/javascript-reference.md) and [`docs/examples/shared-store.md`](docs/examples/shared-store.md).

**When you ARE writing module-level state in a feature with multiple bundles, route it through `createSharedStore`.** This is non-negotiable.

**Before importing from one bundle's entry into another bundle's tree**, double-check that you aren't dragging in heavy code as a side-effect. Pulling a single symbol from a bundle entry that side-effect-imports the whole feature (poller, SSE, leader, heartbeat, …) inflates the consumer bundle. Pull the symbol from the leaf module that defines it instead.

### A window's tabs and its menu's submenu are ONE list

**Whatever a menu offers, its window offers as a tab; whatever the window has as a tab, the menu offers as a row.** A user who learns one learns the other, and the two lists drifting is what makes a native window feel like a different product from the dock that opened it.

**One declaration does it**, and a window that replaces a menu owes it: `App::menu( $slug, $tabs, $gate )`. `$tabs` is an ordered `id => label` map (a callable when caps decide the list), `$gate` the per-user opt-in that chooses between this window and the classic screen. From that one block:

- the dock's submenu for `$slug` becomes these tabs — same labels, same order — with the first one as the tile's own label rather than a duplicate row;
- each row's URL is the menu's own tagged `os_tab=<id>`, which `tryNativeUrlRemap()` turns into the window's `tab` open-time param for **every** remap, no per-window wiring;
- `tab` becomes declared state and the runtime writes it on `mount` and on `reopen`;
- the tabs reach the client view as `menuTabs` in the config extra, and **the view renders its strip from that list** — the only way the strip and the submenu cannot drift.

The gate is the only thing it does NOT decide: with the opt-in off the dock keeps wp-admin's own submenu, which is right, because the classic screen is what those rows open. A gate that changes a server-side registration **must spend a menu refresh when it saves** (see the settings note above) — that is why the Beta toggles do.

**Name the wp-admin page each tab replaces** (`'new' => array( 'label' => …, 'page' => 'post-new.php' )`). That is what lets the shell claim those URLs for the window wherever they are reached — a link in another window, the admin bar's "+ New", a workspace's launch list — and what tells the dock which of wp-admin's own rows it may drop. Every row NOT named is kept and follows the window's tabs, so a plugin's page under that menu stays reachable; dropping the whole submenu is how a first version of this made a plugin's screens vanish. A tab that is not a page you can ask for cold (the Plugins file editor, opened on a file you picked) names no page and gets no row.

The same applies to a window whose page is an admin screen rather than one of the app's own views: it becomes a tab through `wp.os.embedAdminPage()`, not a second window — a tab swaps the body, whatever the page behind it is made of.

### The work area — never size against `#os-area` directly

**Anything that places or frames content on the desktop reads the work area, not the desktop area.** The bottom dock pill floats OVER `#os-area`, so `desktopArea.clientHeight`, `parent.clientWidth / 2` and `getBoundingClientRect()` on the area all describe space the user cannot reach; every surface that guessed at the dock on its own (an 80px padding here, a 100px canvas margin there) was wrong in a different way, and the dock covered content and actions.

`src/work-area/index.ts` owns the one rectangle. It measures the area and every `.os-dock` in the shell body, works out which bands the chrome overlays (`compute.ts` has the rules: only overlap counts, a rail claims the edge nearest its centre), and publishes it as CSS custom properties on `#os-shell` (`--os-work-area-inset-{top,right,bottom,left}`, `--os-work-area-{width,height}`), a JS query (`workAreaRectOf( areaEl )` for a rect in the area's own coordinates, `workAreaInsetsOf( el )` for how far any element hangs outside it, `getWorkArea()` for the snapshot with both coordinate spaces), and change notifications (`subscribeWorkArea`, the `os.work-area.changed` action, the `os-work-area-changed` CustomEvent). Public surface: `wp.os.workArea`.

Place things by default with `workAreaRectOf( parent )` instead of `parent.clientWidth` / `clientHeight`; content framed inside its own box uses `workAreaInsetsOf( host )`. Don't special-case the admin bar or the side docks, and don't let a new floating affordance claim an inset without a conversation. Which surfaces use what, and how dynamic rails behave: [`src/work-area/AGENTS.md`](src/work-area/AGENTS.md).

`tests/vitest/work-area.test.ts` pins the rules; the `.os-area` padding, the `.os-icons` grid and the `.os-widgets` column read the same tokens in `assets/css/desktop.css`.

### Chromeless admin-bar suppression

`is_admin_bar_showing()` short-circuits to `true` in admin context, the `show_admin_bar` filter alone is NOT sufficient inside chromeless iframes. We pair it with `remove_action( 'in_admin_header', 'wp_admin_bar_render', 0 )` on `admin_init`, AND a CSS rule killing the reserved 32px. Do not remove either half.

### Running PHPUnit

`npm run test:php` runs the suite inside a **dedicated wp-env instance** defined by `.wp-env.tests.json` (wp-env's `--config` flag; the `test:php*` scripts pass it for you). The QA instance (`.wp-env.json`, port **8890**) and the tests instance (port **8891**) are two independent stacks; `testsEnvironment: false` in both configs disables wp-env's deprecated built-in dual-environment mode. Ports are remapped from wp-env's defaults so both coexist with the user's Core-checkout dev environment on 8889. CI uses the same scripts.

```bash
npm run env:start:tests   # idempotent; brings the PHPUnit wp-env instance up if needed
npm run test:php          # full suite
npm run test:php -- --filter='Tests_OpenStation_Render'   # one class
npm run test:php:multisite   # same suite as a network install (CI runs both; no extra containers)
npm run env:stop:tests    # before you report results; nothing stops the stack for you
```

`npm run env:start` is for the manual-QA instance only; it no longer brings up test containers. Nothing stops the tests instance either, and `npm run test:php` does neither on purpose (a start per run would slow every `--filter` iteration; a stop per run would throw the warm stack away). So keep the stack warm while you iterate on a request, and stop it before you report, whether that was the whole suite or one class; a restart costs a few seconds, so never leave it up "in case". Never stop a `wp-env-<dir>-tests-<hash>` project whose `<dir>` is not your checkout: it belongs to another session. A second checkout (a worktree) hits `port is already allocated` on 8891 while the main checkout's stack is up; give it its own port (`WP_ENV_PORT=8895`, or the override file described in [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md#manual-qa-and-per-worktree-instances-wp-env)) instead of stopping the other stack.

**In a Claude Code cloud container wp-env does not start** (no outside DNS, and its image builds cannot see the egress proxy). Use `bin/cloud-test-env.sh phpunit` (and `WP_MULTISITE=1 …` for the network run, `bin/cloud-test-env.sh lint` for `lint:php`) instead: it runs the same suite in CI's image and layout, so its failures are real. See [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md#cloud-containers-no-wp-env).

---

## Developer docs — read before, update after

`docs/` is the public contract with third-party plugin authors. Two rules, no exceptions:

1. **Before any task that touches a documented surface, read the relevant doc first.** It's the ground truth for what plugins depend on, reading it tells you whether a change is a bug fix, a backwards-compatible extension, or a breaking change that needs a different approach.
2. **Update the relevant doc in the same change.** A hook change without a doc update ships a lie. A new example code path without an example entry is invisible to the people who need it.

### Doc map

The full index lives in [`docs/README.md`](docs/README.md). Quick reference:

| Path | Read before / update when |
|---|---|
| `docs/README.md` | Top-level index + status legend. |
| `docs/getting-started.md` | The minimum-viable plugin skeleton or bootstrap hook names change. |
| `docs/architecture.md` | A new rendering path, persistence layer, REST route, or payload shape lands; build tooling shifts. |
| `docs/data-model.md` | A table, post type, meta key, option, transient, upload directory or cron hook is added, renamed or removed. **The inventory of every stored name lives there**; a new store without a row on that page is invisible to the next person asking "where does X live?". Read before touching a `desktop_mode_*` value (they are frozen, see above). |
| `docs/api-index.md` | Any public API surface changes (PHP, JS, or events). |
| `docs/agents-security.md` | **Read before writing or widening ANY read path** over posts, comments, terms or users — an ability, a REST route, an AI tool, an app action — and before adding a trigger intake. Carries the authorization checklist the leaks above came from; update it when a boundary moves. |
| `includes/rest/README.md` | A REST route is added or removed, or its permission gate changes. The Permission column is the gate's written contract: state the capability AND the object-level checks, and treat a bare "logged-in" as something to justify. |
| `docs/hooks-reference.md` | Any `apply_filters()` / `do_action()` change: add, rename, remove, signature, default, or status. **The PHP hook contract.** |
| `docs/javascript-reference.md` | Any CustomEvent shape, postMessage bridge message, `wp.os.*` method/property, user meta key, or query flag changes. **The JS contract.** |
| `docs/bridge-protocol.md` | The postMessage bridge protocol, lifecycle steps, or internal sniff points change. |
| `docs/native-windows-proposal.md` | The native-window API, tab system, or framework integration story changes. |
| `docs/event-driven-framework.md` | The event-bus model, activity channels, or window lifecycle events change. |
| `docs/pwa.md` | Caching policy, manifest emission, SW scope/registration, or `wp.os.notify` / `pwa.*` surface changes. |
| `docs/plugin-compat-layer.md` | A chromeless-CSS shim, offset neutralizer, or dock-builder adaptation for a third-party plugin shape is added/changed. |
| `docs/dock-customization.md` | Dock rendering, ordering, or decoration hooks change. |
| `docs/workspaces.md` | The workspace profile shape, the template list, the token-matching rules, the visibility overlay, the per-desk widget column or appearance patch, or the `columns` / `focus` arrangements change. **Two lists must stay equal on both sides:** the shipped template ids (`openstation_workspace_presets()` ↔ `builtInPresets()` in `src/workspaces/presets.ts`) — neither generates the other, and a drifting id silently turns "drop the Commerce desk" into a filter that removes nothing; and the appearance allowlist (`OPENSTATION_WORKSPACE_APPEARANCE_KEYS` ↔ `WORKSPACE_APPEARANCE_KEYS`) — a key on one side only is either a setting a workspace cannot actually paint, or one the server will not persist. **A workspace never writes:** rails, widget column and appearance are all views over the user's own state, restored on exit. Anything that persists a workspace's value into `navPlacement`, the enabled-widget list or the settings is a bug, not a feature. |
| `docs/desktop-themes.md` | The desktop-theme manifest format, icon/texture slot lists, value grammar, or fallback semantics change. **Slot names must stay equal on both sides** (`openstation_desktop_theme_icon_slots()` ↔ `src/desktop-themes/slots.ts`). |
| `docs/mio.md` | Mio's simulation, appearance/physics config keys, layer stacking, or `wp.os.mio` surface changes. **Mio's default colours are the brand contract, not taste** — they are derived from Miomesh in the brand guidelines and pinned by `tests/vitest/mio-brand-fidelity.test.ts`; read "Mio wears the brand" before retuning a hue, a lightness or either flat colour. **The four soft-body failure modes documented there (no core particle; edge-normal pressure; one rest shape shared by every spring family; angular-order constraint against folding) are load-bearing — read before touching `src/mio/soft-body.ts`. So is "a glow is a dilated silhouette, not a fat outline" — read before touching how any pass in `src/mio/render.ts` places a boundary or picks an alpha; a normal offset folds inside-out past the local radius of curvature (7 px on the shipped `star`), and a single flat-alpha band is a slab with a cliff however wide you make it.** |
| `docs/multisite.md` | Anything cross-site changes: the network admin, the Network Admin dock tile, session scoping. **Nothing that leaves the current site can be a window** — WordPress sends `X-Frame-Options: SAMEORIGIN` on every admin response, and a sibling site or the network admin is a different origin on two of the three network shapes. Read that section before proposing one. |
| `docs/files-on-desktop.md` | Desktop file/folder behavior, tile metadata, or placement changes. |
| `docs/folder-sharing.md` | Folder-sharing API, ACL model, or REST routes change. |
| `docs/migration-*.md` | A breaking change ships, write a migration note here in the same PR. |
| `docs/DEVELOPMENT.md` | Local-dev setup, build, or test workflow changes. |
| `docs/RELEASE.md` | The release process changes. |
| `docs/examples/*.md` | The hook, API, or component the example uses changes. **One example per surface.** |
| `docs/examples/README.md` | A new example is added or an existing one is renamed. |
| `docs/app-framework.md` | The `.os.php` format, `App::*` fluent API, `State` typing rules, the `$os` contracts, the view attribute vocabulary (`os-action`, `os-bind`, …), the dispatch wire shape, or the client runtime's behaviour changes. **Slot names must stay equal on both sides** (`App::normalise_control()` ↔ `src/app-runtime/types.ts`; `bindings.ts` `DEFAULT_EVENTS` ↔ the "natural event" table). |

**Rules of thumb:**

- If an example stops working because the hook it uses changed, update the example in the same PR. Never leave a broken example.
- A documented "Stable" signature changing in a backwards-incompatible way is a breaking change, surface it to the user before shipping.
- If a change spans a surface that doesn't yet have an example (new public API), add one under `docs/examples/` and index it in `examples/README.md`.
- If a change adds a whole new surface with no doc yet, ask whether it deserves its own `docs/*.md` or fits as an example. Default to an example unless the surface has meaningful architectural weight.

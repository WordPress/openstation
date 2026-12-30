# Releasing `openstation`

Maintainer guide. Users install by downloading `/releases/latest/download/openstation.zip`.

## Cutting a release

First check that Monday's CI run on trunk passed (Actions → CI, event `schedule`). It uses the newest WordPress and Plugin Check, as WordPress.org does; the other runs use fixed versions.

```bash
./bin/release.sh 1.2.0
```

Bumps all four version locations, refreshes translation files (`npm run i18n`) — in that order, because `wp i18n make-pot` reads `Project-Id-Version` from the plugin header, so extracting first would stamp the catalogues with the *previous* version — drafts a `= X.Y.Z =` changelog block into `readme.txt` from GitHub's auto-generated release notes, then stops at **a single interactive gate**: it shows the block and requires an explicit `y` to continue — on every path, including `--skip-changelog` and resumed runs, and with a loud warning if the block is missing. Editing `readme.txt` while the prompt waits is supported: the bump commit picks up the file as saved, and the script re-prints the block if it changed. Answering `n` stops the release with nothing committed; fix the block and re-run — leftovers are tolerated, the draft merge is idempotent, and your edits survive, so the re-run lands straight back at the gate. If `readme.txt` already has a `= X.Y.Z =` block (hand-written, or committed by a feature PR), the draft still runs: existing entries are kept, only drafted bullets not already present verbatim are appended, and the appended ones are listed — watch for semantic duplicates. After confirmation it commits the bump and the language churn together, pushes to trunk, **waits for CI green**, tags, pushes the tag. Nothing is committed before the gate, so answering `n` leaves the bumped version files and refreshed catalogues in the working tree only. Aborts cleanly if you're not on trunk, local trunk is out of sync with origin, CI fails, or the working tree has changes beyond the script-owned files (`languages/`, `readme.txt` and the version files from an aborted attempt are fine; `bump-version.sh` rewrites them deterministically and they're swept into the bump commit). Resumable — re-running after a mid-flow failure picks up where it left off. The resume path requires the bump to be **committed**, not merely written: matching version strings in a dirty tree mean an earlier run stopped at the gate, so the re-run redoes the bump and commits it rather than tagging the pre-bump commit.

Flags:

- `--skip-i18n` — skip the translation-file refresh. Use for hotfix releases where you don't want `.pot`/`.po`/`.json` churn in the bump commit.
- `--skip-changelog` — skip drafting the `readme.txt` changelog block. Use when you've already hand-written it, or for hotfixes with nothing notable to log. The interactive changelog confirmation still runs; only the drafting step is skipped.
- `--dry-run-changelog` — print the changelog draft that would be inserted into `readme.txt`, then exit without modifying any files or pushing.

The tag push fires [`.github/workflows/release.yml`](../.github/workflows/release.yml), three jobs in sequence:

| Job | Holds | Does |
|---|---|---|
| `build` | a read-only token, no secrets, no Actions cache | checks out the tag, runs the version gate, builds and packages `openstation.zip` and `openstation-beta.zip`, uploads them as the `release-zips` artifact |
| `github-release` | `contents: write` | creates the GitHub Release with both zips attached (tag pushes only) |
| `wordpress-org` | the SVN credentials, through the `wordpress-org` environment | deploys stable tags to WordPress.org |

The build runs every dependency and build tool, so it is the job most likely to execute something hostile, and it holds nothing worth stealing. The two publishing jobs download the artifact and run no project code.

Requires the `gh` CLI authenticated on github.com (`gh auth status --hostname github.com`).

## The WordPress.org deploy

The `wordpress-org` job unpacks the zip and hands `build/desktop-mode/` to [`10up/action-wordpress-plugin-deploy`](https://github.com/10up/action-wordpress-plugin-deploy), which commits it to SVN trunk and tags it. Pre-releases are skipped — the job is gated on the tag having no hyphen.

Two of the action's inputs default off a GitHub context that is only correct for a tag push, so the workflow sets both explicitly rather than leaving them implicit — `SLUG` (below) and `VERSION`, which the action derives from `GITHUB_REF` and which would resolve to the *branch* ref on a manual dispatch, producing an SVN tag called `refs/heads/trunk`. `VERSION` is the `build` job's output from the version gate, so the deploy publishes the string that was just verified against all four version locations.

**`SLUG` is set explicitly to `desktop-mode` and must stay that way.** It is the published plugin's SVN path (`plugins.svn.wordpress.org/desktop-mode/`) and its install directory, so it is frozen for the same reason as every other `desktop_mode_*` value in [AGENTS.md](../AGENTS.md): changing it doesn't migrate anything, it points the deploy at a repository that doesn't exist and orphans every installed copy's update check. The action defaults `SLUG` to the GitHub repository name when unset — that default silently matched while the repo was named `desktop-mode`, and broke the moment it was renamed to `openstation`. Never rely on it.

Assets (banners, icons, screenshots) come from `.wordpress-org/`, the action's default `ASSETS_DIR`; the job sparse-checks-out that directory at the tag and nothing else.

### The `wordpress-org` environment

The deploy job runs in a GitHub Environment named `wordpress-org`, which GitHub creates the first time the job runs. Until a repository admin configures it, it changes nothing: the job reads the repository-level `SVN_USERNAME` / `SVN_PASSWORD` secrets as before. To make it a gate (Settings → Environments → `wordpress-org`):

1. Add `SVN_USERNAME` and `SVN_PASSWORD` as **environment** secrets, then delete the repository-level ones. Any workflow on any branch can read a repository secret, so anyone with write access could otherwise read the SVN password by pushing a workflow that prints it.
2. Under **Deployment branches and tags**, choose **Selected branches and tags** and add two rules: tags matching `v*`, and the branch `trunk`. The rule is checked against the ref the run started from: a tag push starts from the tag, but a [re-deploy](#re-deploying-a-published-tag) is dispatched from `trunk`, so a tags-only rule would block every re-deploy. Allowing `trunk` opens nothing else, because a push to `trunk` never starts this workflow; only a dispatch does, and that already requires write access.
3. Optionally add **required reviewers**, so every wp.org deploy waits for a maintainer's approval.

Pair it with a tag ruleset (Settings → Rules) that limits who can create `v*` tags, since pushing one starts a release.

### Re-deploying a published tag

A tag push runs the workflow definition **frozen into that tag's commit**, so a deploy that failed for a workflow-level reason cannot be fixed by re-running it — the re-run replays the same broken definition. Dispatch the workflow from `trunk` instead, which runs the current definition against an existing tag:

```bash
gh workflow run release.yml --repo WordPress/openstation --ref trunk -f tag=v1.0.0
```

The GitHub Release is left untouched: `gh release create` is not idempotent, so the `github-release` job is gated on `github.event_name == 'push'` and skipped on dispatch. Everything else — checkout of the tag, the version gate, build, package, deploy — runs identically. The action itself is idempotent against SVN: a version already published is detected and skipped rather than re-committed.

## Pre-releases

Hyphenated versions publish as GitHub pre-releases, so `/releases/latest` keeps pointing at the last stable. The workflow detects the hyphen and sets `--prerelease` automatically:

```bash
./bin/release.sh 1.2.0-rc1
```

## What each tool does

| Tool | Purpose |
|---|---|
| `bin/bump-version.sh <version>` | Syncs `package.json`, `package-lock.json`, plugin header, `OPENSTATION_VERSION`, `readme.txt` `Stable tag:`, and `packages/openstation-types/package.json`. |
| `bin/package.sh` | Packages `openstation.zip` from HEAD + current built JS and CSS, and the copy of PixiJS that `npm run build` makes. `npm run package:dev` (`OPENSTATION_BUILD_STAMP=1`) stamps the commit into the version (`1.1.7+4832bd85`, header and `OPENSTATION_VERSION` both) so the plugins list on a test site says which build it runs; releases, CI and the preview builds keep the plain version. The ZIP keeps the internal `desktop-mode/` directory so WordPress.org upgrades and dependent plugins continue to resolve the established plugin slug. Derives the expected bundle list from `vite.config.js` TARGETS and ships each target's `<fileBase>.min.js` **only** — the unminified dev bundles (~4–5 MB) stay out of the zip; `openstation_asset_suffix()` falls back to `.min` on installs where they're absent, so a `SCRIPT_DEBUG` site degrades gracefully. Errors if any expected `.min.js` or widget stylesheet is missing under `assets/js/`, if PixiJS is missing under `assets/vendor/`, or if a stale gitignored `.js` or `.css` not produced by any Vite target is left behind there. |
| `bin/release.sh <version>` | Full end-to-end release. |
| `release.yml` — `push: tags: v*` | Build (no credentials), publish the GitHub Release, then deploy stable tags to WordPress.org. |

## Version locations

Five places, kept in sync by `bin/bump-version.sh`:

- `package.json` → `"version"` (and `package-lock.json` via `npm version`)
- `desktop-mode.php` → plugin header `Version:`
- `desktop-mode.php` → `OPENSTATION_VERSION` constant
- `readme.txt` → `Stable tag:` (wp.org rejects submissions when this drifts from the plugin header `Version:`)
- `packages/openstation-types/package.json` → `"version"` (via `npm version --prefix`)

The `build` job re-reads all four at tag time and fails with a clear error if any doesn't match the tag. This catches "forgot to bump one".

## Versioning scheme

Semver: `vMAJOR.MINOR.PATCH`.

- **PATCH** — bug fixes, no API changes.
- **MINOR** — new hooks / JS API / features. Backwards-compatible.
- **MAJOR** — breaking changes to documented PHP hooks, JS API, or the chromeless bridge protocol. Bump with care; plugins extend this shell.

Tags carry the `v` prefix (`v1.2.0`); `package.json` and the plugin header store the bare number.

## Manual packaging

For local testing without publishing:

```bash
npm run package   # packages openstation.zip at the repo root (run npm run build first)
```

The zip has the exact contents the workflow uploads.

## Packaging extensions

Sibling plugins under `extensions/` (e.g. `desktop-mode-popup-siege`,
`desktop-mode-feed-buddy`) are packaged separately with:

```bash
./bin/package-extensions.sh             # writes to dist/
./bin/package-extensions.sh /tmp/out    # writes to a custom dir
./bin/package-extensions.sh /tmp/out desktop-mode-popup-siege
                                        # packages one named extension
```

Each extension produces one `<slug>.zip` under `dist/` (gitignored).
The script iterates every directory under `extensions/` that has a
matching `<slug>.php` plugin file. For each, it:

1. Runs any `bin/fetch-*.sh` scripts the extension ships with — these
   are idempotent vendor fetchers that fill a gitignored
   `assets/vendor/` directory).
2. Stages tracked + untracked-but-not-gitignored files via
   `git ls-files -co --exclude-standard`, so packaging works on
   uncommitted work too. If an extension ships a `.distignore`, matching
   repository-only files are left out of the release artifact.
3. Splices any `assets/vendor/*` working-tree content back in (vendors
   are gitignored by convention so end users still get a zip that
   activates without a setup step).
4. Round-trips through `tar` + `zip` so file modes land at 0644 / 0755
   — same trick `bin/package.sh` uses for the main plugin.

Extensions are versioned independently from the parent plugin; bump
the version in the extension's plugin header before re-packaging.

## Troubleshooting

**`Version mismatch — tag 'X' vs package.json=Y header=Y OPENSTATION_VERSION=Y readme.txt Stable tag=Y`**
You pushed a tag without bumping first, or bumped but didn't push the bump commit before tagging. Fix locally, delete the broken tag (`git push --delete origin vX.Y.Z`), re-tag from the correct commit, push again.

**`bin/release.sh` aborts with "working tree is dirty"**
Commit or stash your in-progress work first. The script refuses to bundle unrelated changes into the bump commit.

**Workflow succeeded but `desktop.min.js` is missing from the zip**
Shouldn't happen — `bin/package.sh` errors out if the build artifacts aren't present, and the release job runs `npm run build` before it. If you see this, the build probably produced zero-byte files; check the `Build` step log.

**Plugin Check fails with `readme_parser_warnings_trimmed_section_changelog`**
The `== Changelog ==` section of `readme.txt` is over the readme parser's limit. The message says 5,000 characters, but the parser counts **words**. WordPress.org truncates the section past that point anyway, so drop the oldest `= X.Y.Z =` entries until it fits; the "Earlier releases are on the GitHub releases page" line at the end covers them. Count with:

```bash
awk '/^== Changelog ==/{f=1;next} /^== /{f=0} f' readme.txt | wc -w
```

**Release created but with no notes / empty notes**
`--generate-notes` pulls from merged PRs since the last tag. If there are none (first release, or only direct pushes to `trunk`), the notes will be sparse. Edit the Release in the GitHub UI after the fact.

## First-time setup checks

Before cutting the first release, confirm:

- Repo Settings → Actions → General → Workflow permissions is set to **Read and write permissions** (needed for `gh release create`).
- The `v*` tag pattern isn't blocked by a tag protection rule.
- CI is passing on `trunk` (the script enforces this before tagging).

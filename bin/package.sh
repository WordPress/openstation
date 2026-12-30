#!/usr/bin/env bash
#
# Build a WordPress-installable plugin zip from HEAD.
#
# Allow-list packaging: only the paths listed in `include` below ship.
# Anything else committed to the repo (build config, tests, dev tooling,
# stray editor recordings, etc.) is excluded by default. To ship a new
# top-level directory or file, add it here intentionally — accidental
# commits at the repo root never end up in a release.
#
# Why not `git archive --format=zip` directly? Git's zip output stores
# Unix mode 0600 for files / 0700 for dirs — after extraction by the WP
# plugin installer, those files are unreadable by the web-server user.
# Round-tripping through `tar` + `zip` lands the entries at the tools'
# defaults (0644 / 0755), which is what WordPress expects.
#
# Build output (the Vite bundles, and PixiJS copied from its npm package)
# is gitignored, so `git archive` skips it. We splice those files in from
# the working tree after extraction. Run `npm run build` first — this
# script packages, it does not build.
#
# OPENSTATION_BUILD_STAMP=1 (`npm run package:dev`) stamps the commit
# into the version, `1.1.7+4832bd85`, so the plugins list on a test site
# says which build it runs: two builds of the same version are
# indistinguishable there otherwise, and an upload that did not take
# looks like one that did. PHP orders such a version after the plain
# one, so the site never offers the WordPress.org release as an "update"
# to a dev build. Off by default: releases, CI's Plugin Check (which
# compares the version to the readme's Stable tag) and the preview
# builds all ship the plain version unless they ask for the stamp.

set -euo pipefail

# The install directory remains `desktop-mode` for WordPress.org upgrade and
# dependent-plugin compatibility. Only the public release artifact is renamed.
prefix="desktop-mode"
out="${1:-openstation.zip}"
root=$(pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Allow-list: the only top-level paths that ship in the zip.
include=(
	"desktop-mode.php"
	"readme.txt"
	"LICENSE"
	"README.md"
	"apps"
	"assets"
	"includes"
	"languages"
)

# Verify each allow-listed path is actually in HEAD — catches typos and
# files that have been removed from the repo without updating the list.
for path in "${include[@]}"; do
	if ! git cat-file -e "HEAD:$path" 2>/dev/null; then
		echo "error: '$path' is in the package allow-list but not present in HEAD." >&2
		echo "       Update the 'include' array in bin/package.sh." >&2
		exit 1
	fi
done

# Vite build output: derive the expected bundle list from the `fileBase`
# entries in vite.config.js — each target builds `<fileBase>.js` (dev)
# and `<fileBase>.min.js` (prod). Adding a new bundle in vite.config.js
# does not require updating this script, and — unlike splicing whatever
# gitignored .js happens to be on disk — stale bundles left behind by
# other branches can never sneak into a release zip.
#
# Only the MINIFIED bundles ship. The unminified dev builds total
# ~4-5 MB (desktop.js alone is >1 MB) and never load at runtime on a
# release install: `openstation_asset_suffix()` (includes/helpers.php)
# probes for `assets/js/desktop.js` and serves `.min` when the dev
# bundles are absent, so even a SCRIPT_DEBUG site degrades gracefully
# instead of 404ing.
mapfile -t bases < <(sed -n "s/^[[:space:]]*fileBase:[[:space:]]*'\([^']*\)',\{0,1\}[[:space:]]*$/\1/p" vite.config.js)

if (( ${#bases[@]} == 0 )); then
	echo "error: no 'fileBase' entries found in vite.config.js." >&2
	echo "       Has the TARGETS map changed shape? Update bin/package.sh." >&2
	exit 1
fi

# App Framework client views are the one family of targets the sed above
# cannot see: `discoverAppTargets()` in vite.config.js builds their
# `fileBase` from a template literal (`apps/${name}`) rather than a
# quoted string. Walk the same directory it walks — every
# `apps/<dir>/<name>.os.ts` becomes `assets/js/apps/<name>[.min].js`.
while IFS= read -r view; do
	bases+=("apps/$(basename "$view" .os.ts)")
done < <(git ls-files -- 'apps/*/*.os.ts')

built=()
for base in "${bases[@]}"; do
	file="assets/js/$base.min.js"
	if [[ ! -f "$file" ]]; then
		echo "error: expected bundle '$file' not found — run 'npm run build' first." >&2
		exit 1
	fi
	built+=("$file")
done

# A widget's stylesheet is built next to its bundle, in both variants:
# `src/plugins/<name>-widget/styles.css` becomes
# `assets/js/widget-<name>[.min].css`.
while IFS= read -r sheet; do
	name="$(basename "$(dirname "$sheet")" -widget)"
	for file in "assets/js/widget-$name.css" "assets/js/widget-$name.min.css"; do
		if [[ ! -f "$file" ]]; then
			echo "error: expected stylesheet '$file' not found. Run 'npm run build' first." >&2
			exit 1
		fi
		built+=("$file")
	done
done < <(git ls-files -- 'src/plugins/*/styles.css')

# PixiJS: `npm run build` copies it from its npm package (`vendor:pixi`).
pixi="assets/vendor/pixi.min.js"
if [[ ! -f "$pixi" ]]; then
	echo "error: '$pixi' not found. Run 'npm run build' first." >&2
	exit 1
fi
built+=("$pixi")

# Reject gitignored files under assets/js/ that no vite target produces:
# stale output from another branch would otherwise be unaccounted for.
# Tracked hand-written files (admin-bar.js, media-library-enhanced.js)
# ship via `git archive` and are not listed here. Dev bundles
# (`<base>.js`) are legitimate on-disk build output — expected but
# not shipped.
declare -A expected=()
for file in "${built[@]}"; do
	expected["$file"]=1
done
for base in "${bases[@]}"; do
	expected["assets/js/$base.js"]=1
done
while IFS= read -r file; do
	if [[ -z "${expected[$file]:-}" ]]; then
		echo "error: '$file' is not produced by any vite.config.js target." >&2
		echo "       Stale build output? Remove it ('git clean -fX assets/js/') and re-run." >&2
		exit 1
	fi
done < <(git ls-files --others --ignored --exclude-standard -- 'assets/js/*.js' 'assets/js/apps/*.js' 'assets/js/*.css')

git archive --worktree-attributes --prefix="$prefix/" HEAD -- "${include[@]}" | tar -x -C "$tmp"

for file in "${built[@]}"; do
	# `assets/js/apps/` and `assets/vendor/` hold nothing tracked, so git
	# archive never creates them.
	mkdir -p "$tmp/$prefix/$(dirname "$file")"
	cp "$file" "$tmp/$prefix/$file"
done

# Stamp the commit into the version when asked: both the plugin header
# and the constant every asset URL and the shell config read.
version=$(sed -n 's/^ \* Version:[[:space:]]*\([^[:space:]]*\).*$/\1/p' "$tmp/$prefix/desktop-mode.php" | head -n 1)
if [[ "${OPENSTATION_BUILD_STAMP:-0}" == "1" ]]; then
	sha=$(git rev-parse --short HEAD)
	version="$version+$sha"
	perl -pi -e "s/^( \* Version:[ \t]*)[^ \t\r\n]+/\${1}$version/; s/(define\( 'OPENSTATION_VERSION', ')[^']+('\s*\))/\${1}$version\${2}/" "$tmp/$prefix/desktop-mode.php"
fi

# `zip -r` UPDATES an existing archive in place — entries removed from
# the staging tree (e.g. dev bundles that no longer ship) would survive
# from a previous run. Always start from a fresh file.
rm -f "$root/$out"
( cd "$tmp" && zip -qr "$root/$out" "$prefix" )

echo "Wrote $out (version $version)"

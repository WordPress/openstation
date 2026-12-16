#!/usr/bin/env bash
# The gate's real-site check: on the job's own site, with the shell on,
# wp-admin loads in a headless browser and the shell boots, with no PHP error
# from the plugin in debug.log and no JavaScript error on the page.
#
# Runs from the job's worktree with FACTORY_PORT set (checks.sh calls it).
# Starts the worktree's QA instance on that port if it isn't up, and leaves it
# running for the job's agents. The browser is factory/bin/browser.
set -euo pipefail

if [ "${FACTORY_ENV:-wp-env}" = cloud ]; then
	# bin/cloud-test-env.sh serves one site per container (one site directory,
	# one database), and a review needs trunk's site next to the job's.
	echo "smoke: FACTORY_ENV=cloud can't serve the job's site and trunk's side by side yet." >&2
	exit 2
fi

port="${FACTORY_PORT:?FACTORY_PORT must be the port of the job}"
url="http://localhost:$port"
session="factory-smoke-$port"
out=".scratch/smoke"
factory="$(cd "$(dirname "$0")" && pwd)"

wp() { npx wp-env run cli wp "$@" 2>/dev/null; }
browser() { "$factory/bin/browser" "-s=$session" "$@"; }

mkdir -p "$out"
WP_ENV_PORT="$port" npm run env:start
wp config set WP_DEBUG_LOG true --raw >/dev/null
wp user meta update admin desktop_mode_mode 1 >/dev/null
wp eval 'file_put_contents( WP_CONTENT_DIR . "/debug.log", "" );'

trap 'browser close >/dev/null 2>&1 || true' EXIT
status=0

# Every browser step can fail; each failure is reported, and the evidence
# below is collected either way, since it usually says why.
if browser open "$url/wp-login.php" >/dev/null &&
	browser fill '#user_login' admin >/dev/null &&
	browser fill '#user_pass' password >/dev/null &&
	browser click '#wp-submit' >/dev/null &&
	browser run-code "async page => { await page.waitForURL( '**/wp-admin/**' ); }" >/dev/null; then
	browser console --clear >/dev/null
	browser goto "$url/wp-admin/" >/dev/null || true
	if ! browser run-code "async page => {
		await page.waitForFunction(
			() => !! ( window.wp?.os && document.querySelector( '#os-shell .os-dock' ) ),
			null,
			{ timeout: 30000 }
		);
	}" >/dev/null; then
		echo "smoke: the shell never booted on $url/wp-admin/" >&2
		status=1
	fi
else
	echo "smoke: could not sign in as admin on $url/wp-login.php" >&2
	status=1
fi
browser screenshot --filename="$out/wp-admin.png" >/dev/null || true

# Uncaught errors and console errors alike, since the console was cleared.
browser --raw console error --all > "$out/console.txt" || echo "The browser's console could not be read." > "$out/console.txt"
wp eval 'echo file_get_contents( WP_CONTENT_DIR . "/debug.log" );' > "$out/debug.log"

php=$( grep -E 'PHP (Fatal|Parse|Recoverable)|PHP [A-Za-z ]+:.*/plugins/desktop-mode/' "$out/debug.log" || true )

if ! grep -q '(Errors: 0,' "$out/console.txt"; then echo "smoke: JavaScript errors on wp-admin:" >&2; cat "$out/console.txt" >&2; status=1; fi
if [ -n "$php" ]; then echo "smoke: PHP errors in debug.log:" >&2; echo "$php" >&2; status=1; fi

[ "$status" = 0 ] && echo "smoke: the shell booted on $url/wp-admin/ with no PHP or JavaScript errors."
exit "$status"

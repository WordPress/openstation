#!/usr/bin/env bash
# The repo's checks. Exit 0 only when the branch is fit to review.
#
# The gate runs this script from the main checkout with the job's worktree as
# the working directory. Keep it deterministic and non-interactive: no watch
# modes, no prompts, nothing that rewrites tracked files.
#
# FACTORY_CHECKS picks how much runs:
#   full (the gate): everything, against the job's own wp-env stacks. Needs
#        Docker and FACTORY_PORT, the job's port: its site is on FACTORY_PORT,
#        PHPUnit on +1. The stacks are keyed to the worktree, so they never
#        touch another checkout's.
#   fast (the builder's stop hook): the host-only part, no Docker.
#
# FACTORY_ENV picks where the WordPress parts run:
#   wp-env (default): the job's own wp-env stacks, as above.
#   cloud: a Claude Code cloud container, where wp-env can't start, through
#        bin/cloud-test-env.sh (CI's image and layout). PHPUnit and phpcs run
#        there today; the site checks don't yet (see smoke.sh).
#
# Plugin Check is not here: it runs in CI on the job's PR, and the factory
# waits for CI to pass before the approver (`factory/bin/job ci`).
set -euo pipefail

mode="${FACTORY_CHECKS:-full}"
factory="$(cd "$(dirname "$0")" && pwd)"

# A fresh worktree is bare; a changed lockfile needs a reinstall.
if [ ! -f node_modules/.package-lock.json ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
	npm ci --prefer-offline --no-audit --no-fund
fi
if [ ! -f vendor/autoload.php ] || [ composer.lock -nt vendor/autoload.php ]; then
	composer install --no-interaction --no-progress
fi

npm run lint
npm run lint:unused
npm run lint:css:unused
npm run typecheck
npm run build
npm run test:js
vendor/bin/phpcs --standard=phpcs-every-file.xml
vendor/bin/phpcs -n
npm run typecheck:php

[ "$mode" = fast ] && exit 0

port="${FACTORY_PORT:?FACTORY_PORT must be the port of the job, as factory/bin/gate sets it}"

if [ "${FACTORY_ENV:-wp-env}" = cloud ]; then
	bin/cloud-test-env.sh phpunit
	WP_MULTISITE=1 bin/cloud-test-env.sh phpunit
	bin/cloud-test-env.sh lint
else
	WP_ENV_PORT=$(( port + 1 )) npm run env:start:tests
	# Only these steps need the PHPUnit stack, so it stops when the checks end,
	# pass or fail. The job's site is another stack and stays up for the reviewers.
	trap 'npm run env:stop:tests >/dev/null 2>&1 || true' EXIT
	npm run test:php:install
	npm run test:php
	npm run test:php:multisite
	npm run lint:php
fi
npm run lint:scripts

# The main checkout's copy, like this script, so a branch can't weaken it.
bash "$factory/smoke.sh"

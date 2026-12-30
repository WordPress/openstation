#!/usr/bin/env bash
#
# Lint every shell and Python script in the repository: ShellCheck reads
# the first kind, Ruff the second.
#
# Scripts are found by their extension or, without one, by their first
# line. A new one is read without being listed anywhere.
#
# Both linters run from a Docker image named by its digest, so nobody has to
# install them, and a new release can't turn a pull request red. To move to
# another version, change its tag and its digest together:
#
#   docker buildx imagetools inspect koalaman/shellcheck:v0.12.0

set -euo pipefail
cd "$(dirname "$0")/.."

shellcheck="koalaman/shellcheck:v0.12.0@sha256:58f379f5dc85dd049c9795f66706745f7cf9c8638f5149f4a5b87c0d42de4149"
ruff="ghcr.io/astral-sh/ruff:0.17.8@sha256:49a800f3cfca89f992186078528dc5b8d331c25256b215b598dabcaa982f98fb"

shell=()
python=()
while IFS= read -r file; do
	[ -f "$file" ] || continue
	case "${file##*/}" in
		*.sh | *.bash) shell+=("$file") ;;
		*.py) python+=("$file") ;;
		*.*) ;;
		*)
			first=""
			IFS= read -r first < "$file" || true
			case "$first" in
				'#!'*python*) python+=("$file") ;;
				'#!'*sh | '#!'*sh\ *) shell+=("$file") ;;
			esac
			;;
	esac
done < <(git -c core.quotePath=false ls-files --cached --others --exclude-standard)

run() {
	docker run --rm --network none --volume "$PWD:/repo:ro" --workdir /repo "$@"
}

status=0
# The `gcc` format leaves out the line itself. ShellCheck's image has no
# locale, so its default format crashes on a line with an accent or a dash.
echo "ShellCheck: ${#shell[@]} files"
run "$shellcheck" --format=gcc "${shell[@]}" || status=1

# The rules that find mistakes: syntax and names (E9, F), errors (PLE) and
# likely bugs (B). Style is left alone. 3.9 is the Python that macOS brings.
echo "Ruff: ${#python[@]} files"
run "$ruff" check --no-cache --target-version py39 --select E9,F,PLE,B "${python[@]}" || status=1

exit "$status"

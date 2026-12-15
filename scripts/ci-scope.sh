#!/usr/bin/env bash
# Decides which CI jobs a push needs (owner rule 2026-12-15). FAIL CLOSED: only a change confined to a known app path runs that
# app's jobs; a change to shared packages, tooling, deploy files or ANY path not listed here, a missing base commit or an empty diff
# runs EVERYTHING. The public-safety job does not use this script: it always runs.
# Input (environment): EVENT_NAME, LAST_GREEN_SHA (push: head of the last successful run of this workflow on the same branch, so a
# cancelled or failed run never hides its changes), BASE_REF (pull request). Output: key=value lines on stdout and, when set,
# appended to $GITHUB_OUTPUT.
set -euo pipefail

event="${EVENT_NAME:-push}"
base=""
if [ "$event" = "pull_request" ] && [ -n "${BASE_REF:-}" ]; then
  base="$(git merge-base "origin/${BASE_REF}" HEAD 2>/dev/null || true)"
elif [ "$event" = "push" ] && [ -n "${LAST_GREEN_SHA:-}" ]; then
  base="${LAST_GREEN_SHA}"
fi

files=""
if [ -n "$base" ] && git cat-file -e "${base}^{commit}" 2>/dev/null; then
  # --no-renames: a rename lists both the old and the new path.
  files="$(git diff --no-renames --name-only "$base" HEAD)"
fi

# Here-strings, not a pipe: with pipefail an early-closing grep -q would turn a match into "no match".
has() { grep -Eq "$1" <<<"$files"; }

# Paths that belong to exactly one app (their own jobs cover them) and paths that are documentation only.
APP_PATHS='^(apps/(server|web|mobile)/|packages/(db|ui|mobile-db)/)'
DOC_PATHS='^(docs/|\.claude/|.*\.md$)'

all=false
server=false
web=false
mobile=false
db=false
code=false

if [ -z "$files" ]; then
  all=true
else
  # Anything that is neither documentation nor a known app path (shared packages, root config, deploy, scripts, workflows...) runs everything.
  unknown="$(grep -Ev "${APP_PATHS}|${DOC_PATHS}" <<<"$files" || true)"
  if [ -n "$unknown" ]; then all=true; fi
fi

if [ "$all" = true ]; then
  server=true
  web=true
  mobile=true
  db=true
  code=true
else
  if has '^apps/server/'; then server=true; fi
  if has '^packages/db/'; then
    db=true
    server=true
  fi
  if has '^(apps/web/|packages/ui/)'; then web=true; fi
  if has '^(apps/mobile/|packages/mobile-db/)'; then mobile=true; fi
  # Code = any changed file that is not documentation or assistant configuration.
  if grep -Evq "${DOC_PATHS}" <<<"$files"; then code=true; fi
fi

# The package-level tests (domain, contracts, sankhya, mobile-db, server unit) matter when the server or the app libraries changed.
packages=false
if [ "$all" = true ] || [ "$server" = true ] || [ "$mobile" = true ]; then packages=true; fi

emit() {
  echo "$1=$2"
  if [ -n "${GITHUB_OUTPUT:-}" ]; then echo "$1=$2" >> "$GITHUB_OUTPUT"; fi
}
emit all "$all"
emit code "$code"
emit packages "$packages"
emit server "$server"
emit db "$db"
emit web "$web"
emit mobile "$mobile"

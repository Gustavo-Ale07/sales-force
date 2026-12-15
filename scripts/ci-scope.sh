#!/usr/bin/env bash
# Decides which CI jobs a push needs (owner rule 2026-12-15). Conservative on purpose: a change to shared packages or tooling,
# a missing base commit or an empty diff runs EVERYTHING; only a change confined to one app runs that app's jobs. The
# public-safety job does not use this script: it always runs.
# Input (environment): EVENT_NAME, BEFORE_SHA (push), BASE_REF (pull request). Output: key=value lines on stdout and, when set,
# appended to $GITHUB_OUTPUT.
set -euo pipefail

event="${EVENT_NAME:-push}"
base=""
if [ "$event" = "pull_request" ] && [ -n "${BASE_REF:-}" ]; then
  base="$(git merge-base "origin/${BASE_REF}" HEAD 2>/dev/null || true)"
elif [ "$event" = "push" ] && [ -n "${BEFORE_SHA:-}" ] && ! [[ "${BEFORE_SHA}" =~ ^0+$ ]]; then
  base="${BEFORE_SHA}"
fi

files=""
if [ -n "$base" ] && git cat-file -e "${base}^{commit}" 2>/dev/null; then
  files="$(git diff --name-only "$base" HEAD)"
fi

has() { printf '%s\n' "$files" | grep -Eq "$1"; }

all=false
server=false
web=false
mobile=false
db=false
code=false

if [ -z "$files" ]; then
  all=true
elif has '^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|turbo\.json|tsconfig[^/]*\.json|\.nvmrc|\.github/|scripts/ci-|packages/(domain|contracts|sankhya)/)'; then
  all=true
fi

if [ "$all" = true ]; then
  server=true
  web=true
  mobile=true
  db=true
  code=true
else
  if has '^apps/server/'; then server=true; fi
  if has '^(packages/db/|deploy/staging/db-roles\.sql)'; then
    db=true
    server=true
  fi
  if has '^(apps/web/|packages/ui/)'; then web=true; fi
  if has '^(apps/mobile/|packages/mobile-db/)'; then mobile=true; fi
  # Code = any changed file that is not documentation or assistant configuration.
  if printf '%s\n' "$files" | grep -Evq '^(docs/|\.claude/|.*\.md$)'; then code=true; fi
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

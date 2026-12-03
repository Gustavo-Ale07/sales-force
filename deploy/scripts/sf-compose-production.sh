#!/usr/bin/env bash
# Manual docker compose for the PRODUCTION stack (project salesforce-production). Same logic as sf-compose.sh, target fixed.
export SF_TARGET_ENV=production
exec "$(dirname "${BASH_SOURCE[0]}")/sf-compose.sh" "$@"

#!/usr/bin/env bash
# Application-only rollback of PRODUCTION to the previous (or a named) commit. Same guards as rollback-staging.sh; the database is never touched.
export SF_TARGET_ENV=production
exec "$(dirname "${BASH_SOURCE[0]}")/rollback-staging.sh" "$@"

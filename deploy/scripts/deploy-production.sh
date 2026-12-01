#!/usr/bin/env bash
# Deploy ONE exact commit to PRODUCTION (stack salesforce-production). Runs ON the VPS as force-deploy. Same guards as deploy-staging.sh.
# ERP order submission stays OFF (the compose file hard-codes every Sankhya write switch to false).
export SF_TARGET_ENV=production
exec "$(dirname "${BASH_SOURCE[0]}")/deploy-staging.sh" "$@"

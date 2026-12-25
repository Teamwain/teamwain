#!/usr/bin/env node
// CLI: node core/merge/bin/merge-pr.mjs <PR#>   (env: NOMERGE=1, FORCE_FULL=1, KEEP_BRANCH=1)
import { main } from '../merge-pr.mjs';

main().then((code) => process.exit(code), (e) => { console.error('merge-pr failed:', e.message); process.exit(1); });

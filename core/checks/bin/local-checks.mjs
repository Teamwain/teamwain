#!/usr/bin/env node
// CLI: node core/checks/bin/local-checks.mjs [--full] [--docs-only] [--secrets-only] [--parallel] [--areas=<csv>|all] [--list] [--verify-stamp]
import { main } from '../main.mjs';

main().then((code) => process.exit(code), (err) => { console.error('local-checks spadl:', err); process.exit(1); });

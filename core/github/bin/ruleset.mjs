#!/usr/bin/env node
// CLI: node core/github/bin/ruleset.mjs [--dry-run | --apply | --remove | --json] [--only branch|tags] [--repo owner/repo]
import { main } from '../ruleset-cli.mjs';

main().then((code) => process.exit(code), (e) => { console.error('ruleset failed:', e.message); process.exit(1); });

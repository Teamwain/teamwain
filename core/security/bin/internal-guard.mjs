#!/usr/bin/env node
// core/security/bin/internal-guard.mjs - CLI entry; the logic lives in ../internal-guard.mjs.
// NOT-WIRED(#758): started by the deploy command that the owner pastes into Cloudflare (templates/starter-app/web-internal/README.*.md); the profile of the internal app is still hidden.
import { main } from '../internal-guard.mjs';

process.exitCode = main();

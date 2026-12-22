#!/usr/bin/env node
// core/security/bin/deps-audit.mjs - CLI entry; the logic lives in ../deps-audit.mjs.
import { main } from '../deps-audit.mjs';

process.exitCode = await main();

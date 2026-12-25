#!/usr/bin/env node
// core/security/bin/ai-addon-guard.mjs - CLI entry; the logic lives in ../ai-addon-guard.mjs.
import { main } from '../ai-addon-guard.mjs';

process.exitCode = main();

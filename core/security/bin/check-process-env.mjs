#!/usr/bin/env node
// core/security/bin/check-process-env.mjs - CLI entry; the logic lives in ../check-process-env.mjs.
import { main } from '../check-process-env.mjs';

process.exitCode = main();

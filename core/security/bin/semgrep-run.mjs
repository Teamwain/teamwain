#!/usr/bin/env node
// core/security/bin/semgrep-run.mjs - CLI entry; the logic lives in ../semgrep.mjs.
import { main } from '../semgrep.mjs';

process.exitCode = main();

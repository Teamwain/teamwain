#!/usr/bin/env node
// core/security/bin/secret-scan.mjs - CLI entry; the logic lives in ../secret-scan.mjs.
import { main } from '../secret-scan.mjs';

process.exitCode = main();

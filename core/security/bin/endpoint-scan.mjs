#!/usr/bin/env node
// core/security/bin/endpoint-scan.mjs - CLI entry; the logic lives in ../endpoint-scan.mjs.
import { main } from '../endpoint-scan.mjs';

process.exitCode = await main();

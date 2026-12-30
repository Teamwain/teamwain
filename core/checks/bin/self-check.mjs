#!/usr/bin/env node
// core/checks/bin/self-check.mjs - CLI entry; the logic lives in ../self-check.mjs.
import { main } from '../self-check.mjs';

process.exitCode = main();

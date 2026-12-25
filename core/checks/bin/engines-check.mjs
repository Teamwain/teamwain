#!/usr/bin/env node
// core/checks/bin/engines-check.mjs - CLI entry; the logic lives in ../engines-check.mjs.
import { main } from '../engines-check.mjs';

process.exitCode = main();

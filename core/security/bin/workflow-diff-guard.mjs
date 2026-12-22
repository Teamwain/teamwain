#!/usr/bin/env node
// core/security/bin/workflow-diff-guard.mjs - CLI entry; the logic lives in ../workflow-diff-guard.mjs. Always runs (no entry-point detection, see POUCENI(#1117) there).
import { main } from '../workflow-diff-guard.mjs';

process.exitCode = main();

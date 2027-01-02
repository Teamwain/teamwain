#!/usr/bin/env node
// Thin CLI of the PR preview (T52a, #586; T52b, #587): see lib/preview-run.mjs. The task `pr-preview` of scripts/workflows/run-task.mjs. `main` returns a number, or a promise of one for the GitHub steps.
import { main } from '../lib/preview-run.mjs';

process.exitCode = await main();

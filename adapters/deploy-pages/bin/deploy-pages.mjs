#!/usr/bin/env node
// Thin CLI of the deploy adapter `pages` (T10d): see lib/run.mjs. The task `deploy-pages` of scripts/workflows/run-task.mjs.
import { main } from '../lib/run.mjs';

process.exitCode = await main();

#!/usr/bin/env node
// Thin CLI of the deploy adapter `command` (T5d): see lib/run.mjs. The task `deploy-command` of scripts/workflows/run-task.mjs.
import { main } from '../lib/run.mjs';

process.exitCode = await main();

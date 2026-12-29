#!/usr/bin/env node
// Thin CLI of the weekly walk through the live app (T196, #1402): see lib/walk.mjs. The task `app-walk` of scripts/workflows/run-task.mjs; the hourly task runs `--which=look`.
import { main } from '../lib/walk.mjs';

process.exitCode = await main();

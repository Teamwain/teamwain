#!/usr/bin/env node
// CLI: node core/train/bin/after-run.mjs  (see core/train/cli/after-run.mjs for the arguments and the environment)
import { main } from '../cli/after-run.mjs';
import { runBin } from '../cli/common.mjs';

runBin('after-run', main);

#!/usr/bin/env node
// CLI: node core/train/bin/batch-finish.mjs  (see core/train/cli/batch-finish.mjs for the arguments and the environment)
import { main } from '../cli/batch-finish.mjs';
import { runBin } from '../cli/common.mjs';

runBin('batch-finish', main);

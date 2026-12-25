#!/usr/bin/env node
// CLI: node core/train/bin/batch-decide.mjs  (see core/train/cli/batch-decide.mjs for the arguments and the environment)
import { main } from '../cli/batch-decide.mjs';
import { runBin } from '../cli/common.mjs';

runBin('batch-decide', main);

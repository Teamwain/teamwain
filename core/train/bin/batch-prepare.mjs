#!/usr/bin/env node
// CLI: node core/train/bin/batch-prepare.mjs  (see core/train/cli/batch-prepare.mjs for the arguments and the environment)
import { main } from '../cli/batch-prepare.mjs';
import { runBin } from '../cli/common.mjs';

runBin('batch-prepare', main);

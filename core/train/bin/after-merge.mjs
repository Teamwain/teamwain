#!/usr/bin/env node
// CLI: node core/train/bin/after-merge.mjs  (see core/train/cli/after-merge.mjs for the arguments and the environment)
import { main } from '../cli/after-merge.mjs';
import { runBin } from '../cli/common.mjs';

runBin('after-merge', main);

#!/usr/bin/env node
// CLI: node core/train/bin/day-summary.mjs  (see core/train/cli/day-summary.mjs for the arguments and the environment)
import { main } from '../cli/day-summary.mjs';
import { runBin } from '../cli/common.mjs';

runBin('day-summary', main);

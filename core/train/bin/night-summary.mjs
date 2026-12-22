#!/usr/bin/env node
// CLI: node core/train/bin/night-summary.mjs  (see core/train/cli/night-summary.mjs for the arguments and the environment)
import { main } from '../cli/night-summary.mjs';
import { runBin } from '../cli/common.mjs';

runBin('night-summary', main);

#!/usr/bin/env node
// CLI: node core/train/bin/pr-health.mjs  (see core/train/cli/pr-health.mjs for the arguments and the environment)
import { main } from '../cli/pr-health.mjs';
import { runBin } from '../cli/common.mjs';

runBin('pr-health', main);

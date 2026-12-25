#!/usr/bin/env node
// CLI: node core/train/bin/master-health-skip.mjs  (see core/train/cli/master-health-skip.mjs for the arguments and the environment)
import { main } from '../cli/master-health-skip.mjs';
import { runBin } from '../cli/common.mjs';

runBin('master-health-skip', main);

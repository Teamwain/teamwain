#!/usr/bin/env node
// CLI: node core/train/bin/tap-captain.mjs  (see core/train/cli/tap-captain.mjs for the arguments and the environment)
import { main } from '../cli/tap-captain.mjs';
import { runBin } from '../cli/common.mjs';

runBin('tap-captain', main);

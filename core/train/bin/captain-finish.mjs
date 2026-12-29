#!/usr/bin/env node
// CLI: node core/train/bin/captain-finish.mjs  (see core/train/cli/finish.mjs for the arguments and the environment)
import { main } from '../cli/finish.mjs';
import { runBin } from '../cli/common.mjs';

runBin('captain-finish', main);

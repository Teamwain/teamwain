#!/usr/bin/env node
// CLI: node core/train/bin/captain-prepare.mjs  (see core/train/cli/prepare.mjs for the arguments and the environment)
import { main } from '../cli/prepare.mjs';
import { runBin } from '../cli/common.mjs';

runBin('captain-prepare', main);

#!/usr/bin/env node
// CLI: node core/train/bin/captain-workflows.mjs  (see core/train/cli/workflows.mjs for the arguments and the environment)
import { main } from '../cli/workflows.mjs';
import { runBin } from '../cli/common.mjs';

runBin('captain-workflows', main);

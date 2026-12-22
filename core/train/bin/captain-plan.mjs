#!/usr/bin/env node
// CLI: node core/train/bin/captain-plan.mjs  (see core/train/cli/plan.mjs for the arguments and the environment)
import { main } from '../cli/plan.mjs';
import { runBin } from '../cli/common.mjs';

runBin('captain-plan', main);

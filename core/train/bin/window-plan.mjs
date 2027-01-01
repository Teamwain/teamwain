#!/usr/bin/env node
// CLI: node core/train/bin/window-plan.mjs  (see core/train/cli/window-plan.mjs for the arguments and the environment)
import { main } from '../cli/window-plan.mjs';
import { runBin } from '../cli/common.mjs';

runBin('window-plan', main);

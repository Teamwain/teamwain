#!/usr/bin/env node
// CLI: node core/train/bin/window-run.mjs  (see core/train/cli/window-run.mjs for the arguments and the environment)
import { main } from '../cli/window-run.mjs';
import { runBin } from '../cli/common.mjs';

runBin('window-run', main);

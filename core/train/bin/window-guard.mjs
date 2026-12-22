#!/usr/bin/env node
// CLI: node core/train/bin/window-guard.mjs  (see core/train/cli/window-guard.mjs for the arguments and the environment)
import { main } from '../cli/window-guard.mjs';
import { runBin } from '../cli/common.mjs';

runBin('window-guard', main);

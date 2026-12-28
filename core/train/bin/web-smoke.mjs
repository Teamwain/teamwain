#!/usr/bin/env node
// CLI: node core/train/bin/web-smoke.mjs  (see core/train/cli/web-smoke.mjs for the arguments and the environment)
import { main } from '../cli/web-smoke.mjs';
import { runBin } from '../cli/common.mjs';

runBin('web-smoke', main);

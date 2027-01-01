#!/usr/bin/env node
// CLI: node core/train/bin/hosting-notify.mjs  (see core/train/cli/hosting-notify.mjs for the arguments and the environment)
import { main } from '../cli/hosting-notify.mjs';
import { runBin } from '../cli/common.mjs';

runBin('hosting-notify', main);

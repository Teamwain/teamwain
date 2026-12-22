#!/usr/bin/env node
// CLI: node core/train/bin/unblock-on-push.mjs  (see core/train/cli/unblock-on-push.mjs for the environment)
import { main } from '../cli/unblock-on-push.mjs';
import { runBin } from '../cli/common.mjs';

runBin('unblock-on-push', main);

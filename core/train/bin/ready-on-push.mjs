#!/usr/bin/env node
// CLI: node core/train/bin/ready-on-push.mjs  (see core/train/cli/ready-on-push.mjs for the environment)
import { main } from '../cli/ready-on-push.mjs';
import { runBin } from '../cli/common.mjs';

runBin('ready-on-push', main);

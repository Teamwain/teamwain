#!/usr/bin/env node
// CLI: node core/train/bin/captain-approval.mjs  (see core/train/cli/approval.mjs for the arguments and the environment)
import { main } from '../cli/approval.mjs';
import { runBin } from '../cli/common.mjs';

runBin('captain-approval', main);

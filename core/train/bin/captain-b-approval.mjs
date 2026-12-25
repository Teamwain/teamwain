#!/usr/bin/env node
// CLI: node core/train/bin/captain-b-approval.mjs  (see core/train/cli/b-approval.mjs for the arguments and the environment)
import { main } from '../cli/b-approval.mjs';
import { runBin } from '../cli/common.mjs';

runBin('captain-b-approval', main);

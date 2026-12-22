#!/usr/bin/env node
// CLI: node core/train/bin/hotfix-check.mjs  (see core/train/cli/hotfix-check.mjs for the arguments and the environment)
import { main } from '../cli/hotfix-check.mjs';
import { runBin } from '../cli/common.mjs';

runBin('hotfix-check', main);

#!/usr/bin/env node
// CLI: node core/train/bin/hotfix-run.mjs  (see core/train/cli/hotfix-run.mjs for the arguments and the environment)
import { main } from '../cli/hotfix-run.mjs';
import { runBin } from '../cli/common.mjs';

runBin('hotfix-run', main);

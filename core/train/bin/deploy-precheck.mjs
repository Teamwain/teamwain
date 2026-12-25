#!/usr/bin/env node
// CLI: node core/train/bin/deploy-precheck.mjs  (see core/train/cli/deploy-precheck.mjs for the arguments and the environment)
import { main } from '../cli/deploy-precheck.mjs';
import { runBin } from '../cli/common.mjs';

runBin('deploy-precheck', main);

#!/usr/bin/env node
// CLI: node core/train/bin/mobile-trial.mjs --open | --check | --answer | --remind  (see core/train/cli/mobile-trial.mjs for the steps and the environment)
import { main } from '../cli/mobile-trial.mjs';
import { runBin } from '../cli/common.mjs';

runBin('mobile-trial', main);

#!/usr/bin/env node
// CLI: node core/train/bin/flake-hunt.mjs [--check-skip]  (see core/train/cli/flake-hunt.mjs for the arguments and the environment)
import { main } from '../cli/flake-hunt.mjs';
import { runBin } from '../cli/common.mjs';

runBin('flake-hunt', main);

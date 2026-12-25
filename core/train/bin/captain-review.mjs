#!/usr/bin/env node
// CLI: node core/train/bin/captain-review.mjs  (see core/train/cli/review.mjs for the arguments and the environment)
import { main } from '../cli/review.mjs';
import { runBin } from '../cli/common.mjs';

runBin('captain-review', main);

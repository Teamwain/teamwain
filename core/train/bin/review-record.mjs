#!/usr/bin/env node
// CLI: node core/train/bin/review-record.mjs  (see core/train/cli/review-record.mjs for the arguments and the environment)
import { main } from '../cli/review-record.mjs';
import { runBin } from '../cli/common.mjs';

runBin('review-record', main);

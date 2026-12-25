#!/usr/bin/env node
// CLI: node core/train/bin/batch-report.mjs  (see core/train/cli/batch-report.mjs for the arguments and the environment)
import { main } from '../cli/batch-report.mjs';
import { runBin } from '../cli/common.mjs';

runBin('batch-report', main);

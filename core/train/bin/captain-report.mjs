#!/usr/bin/env node
// CLI: node core/train/bin/captain-report.mjs  (see core/train/cli/report.mjs for the arguments and the environment)
import { main } from '../cli/report.mjs';
import { runBin } from '../cli/common.mjs';

runBin('captain-report', main);

#!/usr/bin/env node
// CLI: node core/train/bin/master-health-report.mjs  (see core/train/cli/master-health-report.mjs for the arguments and the environment)
import { main } from '../cli/master-health-report.mjs';
import { runBin } from '../cli/common.mjs';

runBin('master-health-report', main);

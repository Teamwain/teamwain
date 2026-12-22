#!/usr/bin/env node
// CLI: node core/train/bin/batch-push-wf.mjs  (see core/train/cli/batch-push-wf.mjs for the arguments and the environment)
import { main } from '../cli/batch-push-wf.mjs';
import { runBin } from '../cli/common.mjs';

runBin('batch-push-wf', main);

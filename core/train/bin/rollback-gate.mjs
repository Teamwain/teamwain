#!/usr/bin/env node
// CLI: node core/train/bin/rollback-gate.mjs  (see core/train/cli/rollback-gate.mjs for the arguments and the environment)
import { main } from '../cli/rollback-gate.mjs';
import { runBin } from '../cli/common.mjs';

runBin('rollback-gate', main);

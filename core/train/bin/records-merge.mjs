#!/usr/bin/env node
// CLI: node core/train/bin/records-merge.mjs  (see core/train/cli/records-merge.mjs for the environment)
import { main } from '../cli/records-merge.mjs';
import { runBin } from '../cli/common.mjs';

runBin('records-merge', main);

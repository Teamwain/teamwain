#!/usr/bin/env node
// CLI: node core/train/bin/newfn-run.mjs --functions a,b --list-hash H --request-sha SHA [--plan]  (see core/train/cli/newfn-run.mjs for the arguments and the environment)
import { main } from '../cli/newfn-run.mjs';
import { runBin } from '../cli/common.mjs';

runBin('newfn-run', main);

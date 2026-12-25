#!/usr/bin/env node
// CLI: node core/train/bin/wf-veto-verify.mjs  (see core/train/cli/wf-veto-verify.mjs for the arguments and the environment)
import { main } from '../cli/wf-veto-verify.mjs';
import { runBin } from '../cli/common.mjs';

runBin('wf-veto-verify', main);

#!/usr/bin/env node
// CLI: node core/train/bin/newfn-request.mjs --request | --tap | --settle-failed | --names-at <sha>  (see core/train/cli/newfn-request.mjs for the arguments and the environment)
import { main } from '../cli/newfn-request.mjs';
import { runBin } from '../cli/common.mjs';

runBin('newfn-request', main);

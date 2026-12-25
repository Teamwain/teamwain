#!/usr/bin/env node
// CLI: node core/train/bin/mobile-release.mjs --request | --tap | --tag | --watch  (see core/train/cli/mobile-release.mjs for the steps and the environment)
import { main } from '../cli/mobile-release.mjs';
import { runBin } from '../cli/common.mjs';

runBin('mobile-release', main);

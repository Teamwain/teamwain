#!/usr/bin/env node
// core/security/bin/endpoint-probe.mjs - CLI entry; the logic lives in ../endpoint-probe.mjs.
// POUCENI(#607, #758): exitCode + flush instead of a bare process.exit() (a big output was cut; open sockets held node after the summary).
import { main, exitAfterFlush } from '../endpoint-probe.mjs';

exitAfterFlush(await main());

#!/usr/bin/env node
// core/dispatch/bin/same-report.mjs — T195 (#1401): `node core/dispatch/bin/same-report.mjs --repo <owner/name> --branch <main branch> --idea <N> --files '<path,path>'`, for the role Zadavatel
// (templates/*/routines): was a bug in these files reported and fixed twice already? One line of JSON: { third, earlier, undo }, or { third: false, unknown: true } when GitHub could not be read.
import { main } from '../same-report.mjs';

process.exitCode = main(process.argv.slice(2));

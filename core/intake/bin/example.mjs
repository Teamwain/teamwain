#!/usr/bin/env node
// core/intake/bin/example.mjs — `node core/intake/bin/example.mjs <file.xlsx|file.xlsm|file.csv>`: a table a person gave as an example (T98, #962), for the roles
// Zadavatel, Implementátor and Recenzent (templates/*/routines): the first and the last rows, formulas and results, always fenced as data; what is left out is said. Local only: no network, nothing is run.
import { main } from '../cli.mjs';

process.exitCode = await main(['--ai', '--json', '--values', '--rows', '--', ...process.argv.slice(2)]);

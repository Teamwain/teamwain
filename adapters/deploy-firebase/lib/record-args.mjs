// Ported from <upstream> scripts/deploy/lib/record-args.mjs @ 52b4414123cebb8f1615b1d5020ae99dfb4d0db7 (UPSTREAM.md)
// Options and write scope of `record` (T-RECORD-SAFE). Pure functions - no I/O, testable without a build.
//
// Why: `record` WITHOUT `--only` once wrote the fingerprints of ALL functions of a codebase. Functions that had not been deployed then
// looked deployed and the plan stopped proposing them (10 Oct 2026). So a whole codebase is written only explicitly (`--all --yes`) and
// everything else is an error before any build is loaded or any file is touched.

export const USAGE = `Usage: node adapters/deploy-firebase/bin/record.mjs --config <file> [--codebase=<cb>] (--only a,b,c | --all --yes) [--dry-run]

After a SUCCESSFUL deploy, writes the fingerprints into <files.fingerprintsDir>/<codebase>.json (the git tag is only printed).

  --config <file>   teamwain.config.json (default: teamwain.config.json); the project root is the directory of the file
  --codebase=<cb>   codebase name (default: default); also "--codebase <cb>"
  --only a,b,c      writes ONLY the listed functions (the ones really deployed); the others keep their old fingerprint
  --all             writes ALL functions of the codebase - only when every step of the plan passed; without --yes it is a dry-run
  --yes             confirmation for --all (without it nothing is written)
  --dry-run         shows what would be written and writes nothing
  --pr              after the write, opens a record branch and a PR into the default branch and merges it - only through the approval
                    step of the project (requireApproval) and locked to the head the checks saw. Only with --only (a partial batch is the
                    normal state; --all --pr is refused). Without approval the PR stays open and the exit code is 3.
  --no-next-step    does not print the closing "Next step: git add/commit + git tag" (for scripts that commit the record themselves)
  --help, -h        this help

Without --only and without --all the tool ends with an error and writes nothing.`;

const VALUE_OPTS = new Set(['--codebase', '--only', '--config']);
const FLAG_OPTS = new Set(['--all', '--yes', '--dry-run', '--pr', '--no-next-step', '--help', '-h']);

/**
 * Parses argv (without node and the script path). Never throws - errors are returned in `errors`.
 * @returns `{ help, config, codebase, only, all, yes, dryRun, pr, noNextStep, errors }`; `only` is an array of names, or null.
 */
export function parseRecordArgs(argv) {
  const out = { help: false, config: 'teamwain.config.json', codebase: 'default', only: null, all: false, yes: false, dryRun: false, pr: false, noNextStep: false, errors: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const eq = arg.indexOf('=');
    const name = arg.startsWith('--') && eq > 0 ? arg.slice(0, eq) : arg;
    if (FLAG_OPTS.has(name) && eq < 0) {
      if (name === '--help' || name === '-h') out.help = true;
      else if (name === '--all') out.all = true;
      else if (name === '--yes') out.yes = true;
      else if (name === '--pr') out.pr = true;
      else if (name === '--no-next-step') out.noNextStep = true;
      else out.dryRun = true;
    } else if (VALUE_OPTS.has(name)) {
      // The value is after "=", or in the next argument - which must not be an option (`--only --dry-run`).
      const value = eq > 0 ? arg.slice(eq + 1) : argv[i + 1];
      if (eq < 0) i++;
      if (value === undefined || value === '' || (eq < 0 && value.startsWith('-'))) {
        out.errors.push(`option ${name} requires a value`);
        if (eq < 0 && value?.startsWith('-')) i--;
        continue;
      }
      if (name === '--codebase') out.codebase = value;
      else if (name === '--config') out.config = value;
      else {
        const names = value.split(',').map((s) => s.trim()).filter(Boolean);
        if (!names.length) out.errors.push('--only: empty function list');
        else out.only = names;
      }
    } else if (FLAG_OPTS.has(name)) {
      out.errors.push(`option ${name} takes no value (${arg})`);
    } else {
      out.errors.push(arg.startsWith('-') ? `unknown option ${arg}` : `unexpected argument ${arg}`);
    }
  }
  if (!out.help) {
    if (out.only && out.all) out.errors.push('--only and --all are mutually exclusive');
    if (!out.only && !out.all && !out.errors.length) {
      out.errors.push('missing --only a,b,c (only the deployed functions) or --all --yes (the whole codebase); without them nothing is written');
    }
    if (out.yes && !out.all) out.errors.push('--yes belongs only to --all');
    // AC (13 Oct 2026): --pr merges a record PR without a human. A whole codebase (--all) would record the fingerprints of undeployed functions of a partial batch.
    if (out.pr && out.all) out.errors.push('--pr only with --only a,b,c (only the really deployed functions); write --all --yes without --pr and open the PR by hand');
  }
  return out;
}

/**
 * Decides what is written. `currentNames` = functions the codebase really exports.
 * @returns `{ errors, names, write, note }` - `write:false` = print only (dry-run, or --all without --yes).
 */
export function resolveRecordScope(args, currentNames) {
  const have = new Set(currentNames);
  if (args.only) {
    const unknown = args.only.filter((n) => !have.has(n));
    if (unknown.length) return { errors: [`--only: unknown functions in codebase '${args.codebase}': ${unknown.join(', ')}`], names: [], write: false, note: '' };
    return { errors: [], names: args.only, write: !args.dryRun, note: '' };
  }
  const names = [...have].sort();
  if (!args.yes) {
    return { errors: [], names, write: false, note: `--all would write ${names.length} functions of codebase '${args.codebase}' - without --yes nothing is written (dry-run)` };
  }
  return { errors: [], names, write: !args.dryRun, note: `--all --yes: ${names.length} functions of codebase '${args.codebase}'` };
}

/**
 * Builds the `functions` content of the fingerprint file. `only` = null -> full replacement (`--all`); otherwise only the listed names
 * overwrite the old fingerprint and the rest is kept (functions the codebase no longer has drop out).
 */
export function mergeFunctions({ prev, current, only }) {
  const functions = only
    ? { ...Object.fromEntries(Object.entries(prev ?? {}).filter(([n]) => n in current)),
        ...Object.fromEntries(only.map((n) => [n, current[n]])) }
    : current;
  return Object.fromEntries(Object.keys(functions).sort().map((n) => [n, functions[n]]));
}

#!/usr/bin/env node
// Port of <upstream> scripts/release/assume-ready-guard.mjs: captain safeguard - `assume_ready=true` (take ALL open PRs, even without the
// ready-to-ship label) is allowed only together with `dry_run=true`. A live run with assume_ready would merge PRs nobody approved.
//
//   EVENT=workflow_dispatch ASSUME=true DRY_RUN=false node core/train/bin/assume-ready-guard.mjs   -> exit 1 + message
//
// Exit 0 = fine, 1 = forbidden combination. Fail closed: only the exact value `true` counts as dry (anything else = live) and as assume.
// Called as the first step of the first job (`guard`) of the captain workflow.

export function check(env = process.env) {
  const assume = env.ASSUME === 'true';
  const dry = env.DRY_RUN === 'true';
  return env.EVENT === 'workflow_dispatch' && assume && !dry ? { ok: false } : { ok: true };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (!check().ok) {
    console.error('::error title=assume_ready without dry_run::assume_ready=true is allowed only with dry_run=true (a plan rehearsal). A live run would merge PRs without the ready-to-ship label. Run again with dry_run=true, or assume_ready=false.');
    process.exit(1);
  }
  console.log('assume-ready-guard: ok');
}

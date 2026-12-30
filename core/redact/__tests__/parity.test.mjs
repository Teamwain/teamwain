// Parity (T24e, #569): every place that hides a secret goes through core/redact; a local regex next to a call site is a defect (audit A-S3, B-N1).
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fakeKeys } from '#core/security/secret-scan-selftest.mjs';
import { redactSecrets as adapterRedact } from '#core/adapters/redact.mjs';
import { redactSecrets as humanRedact } from '#core/human/redact.mjs';
import { redactLine } from '#core/dispatch/dispatcher-io.mjs';
import { mask } from '#core/dispatch/state-issue.mjs';
import { redact as ledgerRedact } from '#core/dispatch/dispatch-ledger.mjs';
import { notifyChannel } from '#core/dispatch/notify-channel.mjs';
import { brief } from '#core/setup/steps/exec.mjs';
import { redact as commonRedact } from '#bin/commands/common.mjs';
import { redact as codexRedact } from '#adapters/sessions-codex/lib/fire.mjs';
import { redact as copilotRedact } from '#adapters/sessions-github-copilot/lib/fire.mjs';
import { redact as routinesRedact } from '#adapters/sessions-claude-routines/lib/fire.mjs';
import { redact as firebaseRedact } from '#adapters/deploy-firebase/lib/redact.mjs';
import { briefOf } from '#core/ops/release-timer-api.mjs';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const keys = fakeKeys();
const SHORT = [['gh', 'p_', 'AB123456'], ['sk-', 'proj-', 'Ab_c-123456'], ['sk-', 'ant-', 'XYZ_123456'], ['github_', 'pat_', 'A_B_123456'], ['tr', 'ig_', 'abc123XYZ789']].map((p) => p.join(''));
const CORPUS = [...Object.values(keys).filter((v) => !v.startsWith('-----')), ...SHORT];

/** Every wrapper that is exported and used as "the redaction" of its area. */
const WRAPPERS = {
  'core/adapters/redact': adapterRedact,
  'core/human/redact': humanRedact,
  'dispatcher-io redactLine': redactLine,
  'state-issue mask (public issue)': mask,
  'dispatch-ledger redact': ledgerRedact,
  'notify channel without its own redact': notifyChannel({ send: async () => ({ sent: true }) }).redact,
  'setup exec brief': brief,
  'bin common redact': commonRedact,
  'sessions-codex': codexRedact,
  'sessions-github-copilot': copilotRedact,
  'sessions-claude-routines': routinesRedact,
  'deploy-firebase': firebaseRedact,
  'release-timer brief': briefOf('not-the-token-value-xyz'),
};

describe('every wrapper hides every token shape', () => {
  for (const [name, fn] of Object.entries(WRAPPERS)) {
    test(name, () => {
      for (const value of CORPUS) {
        const out = String(fn(`prefix ${value} suffix`));
        assert.ok(!out.includes(value), `${name} leaked a token shape (${value.slice(0, 3)}…)`);
      }
    });
  }
});

describe('no local redaction regex is left next to a call site', () => {
  // Files that MAY mention a token prefix in code, each with the reason. A new file here is a decision, not an accident.
  const ALLOWED = {
    'core/redact/index.mjs': 'the module',
    'core/redact/patterns.mjs': 'T73d: browser mirror of the shapes of the scan, kept equal by browser.test.mjs',
    'core/security/secrets.mjs': 'the shapes of the scan (the source of the patterns)',
    'core/security/secret-scan-selftest.mjs': 'fake keys of the self test',
    'adapters/deploy-firebase/lib/redact.mjs': 'firebase-log constructs with labelled markers (Google tokens, signed URLs); it ends with the shared redaction',
    'adapters/sessions-claude-routines/lib/constants.mjs': 'validates the SHAPE of a routine token it must hold (not a redaction)',
    'adapters/sessions-claude-routines/lib/options.mjs': 'validates the SHAPE of a routine token (not a redaction)',
    'core/doctor/checks-tokens.mjs': 'T24d (#568): reads only the PREFIX of the token doctor was given (classic ghp_ = warning); it prints no value (not a redaction)',
    'core/runners/pool-github.mjs': 'validates the shape of a token it accepts (not a redaction)',
    'deploy/server/runner-pool/pool-github.mjs': 'verbatim render of core/runners/pool-github.mjs (T68: a project that enables servers.runnerPool commits it)',
    'worker/src/input.mjs': 'the Worker is a separate runtime (cannot import core); validates the shape of a token (not a redaction)',
    'core/ui/status.mjs': 'dashboard guard (T10e, owned by the UI work #546): to be switched to core/redact when that work lands',
    'ui/js/composer.js': 'browser code of the dashboard (#546): cannot import core',
    'ui/js/strings.js': 'browser text of the dashboard (#546)',
  };
  test('only the listed files carry a token prefix in code', () => {
    const files = execFileSync('git', ['ls-files', '*.mjs', '*.js'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(Boolean)
      .filter((f) => !/__tests__|\.test\./.test(f));
    const hits = files.filter((f) => /gh\[pousr\]_|github_pat_|sk-ant-|\bsk-\[/.test(readFileSync(join(ROOT, f), 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n')));
    const unexpected = hits.filter((f) => !Object.hasOwn(ALLOWED, f));
    assert.deepEqual(unexpected, [], `a local token regex in ${unexpected.join(', ')}: call core/redact instead`);
    for (const f of Object.keys(ALLOWED)) assert.ok(files.includes(f) || f === 'core/redact/index.mjs', `${f} no longer exists: remove it from ALLOWED`);
  });
});

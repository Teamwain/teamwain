// Ported from <upstream> scripts/ops/__tests__/secret-rotation-plan.test.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - SEC-ROTATE-1, GENERALISED (T4g #171); the plan lives in the Firebase adapter because it prints Google Cloud commands.
// Upstream tested a fixed catalogue of one product (15 names, provider texts, the window / notebook split over the product's runtime-SA map). The port keeps what is generic:
// the commands (a prompt / a pipe, byte counts, CRLF, never a value), the plan steps and the consumers from the registry; the product's catalogue and window logic are listed as omitted.
// node --test, no network, no disk (pure functions).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STATE, evaluateRotation, parseRotationData } from '#core/security/secret-rotation.mjs';
import { commandsFor, consumersOf, renderPlan, renderTable } from '../lib/secret-rotation-plan.mjs';

const NOW = new Date('2026-12-10T12:00:00Z');
const E = (over = {}) => ({ name: 'MAIL_API_KEY', maxAgeDays: 90, lastRotated: '2026-10-01', ...over });
const data = (...secrets) => ({ schemaVersion: 1, secrets });
const REGISTRY = { functions: [
  { name: 'sendMail', class: 'critical', secrets: ['MAIL_API_KEY', 'OTHER_KEY'] },
  { name: 'digest', class: 'normal', secrets: ['MAIL_API_KEY'] },
  { name: 'oldHook', class: 'frozen', secrets: ['MAIL_API_KEY'] },
  { name: 'plain', class: 'normal', secrets: [] },
] };


test('commands for a new version: a prompt + a pipe through stdin, byte counts and the CRLF check, no echo of a value, disable (never destroy)', () => {
  const c = commandsFor(E({ expectedBytes: 44 }), { project: 'acme-demo', region: 'europe-west3', live: ['sendMail', 'digest'] });
  const all = [...c.add, ...c.check, ...c.pinned, ...c.disable].join('\n');
  assert.match(c.add[0], /^read -rs -p 'MAIL_API_KEY \(paste the NEW value, Enter\): ' V; echo$/);
  assert.match(c.add[3], /gcloud secrets versions add MAIL_API_KEY --data-file=- --project=acme-demo; unset V$/);
  assert.match(c.add[1], /wc -c/);
  assert.match(c.add[2], /tr -cd '\\r\\n' \| wc -c/);
  assert.match(c.check[0], /# -> 44$/);
  assert.match(c.pinned[0], /^for fn in sendMail digest; do$/);
  assert.match(c.disable[1], /versions disable <OLD_VERSION> .* # disable, NOT destroy/);
  assert.doesNotMatch(all, /echo "\$V"|echo \$V|printf '%s\\n' "\$V"|\bdestroy\b(?! *$)|versions destroy|--data=|--data-file=\S*\.txt/);
  assert.deepEqual(commandsFor(E(), {}).pinned, [], 'no live consumers = no pinned-version loop');
  assert.match(commandsFor(E(), {}).add[3], /--project=<PROJECT_ID>/);
  assert.throws(() => commandsFor({ name: 'bad name; rm -rf /' }, {}), /invalid secret name/);
});

test('consumersOf: from the registry, live vs frozen vs critical; no registry = none', () => {
  assert.deepEqual(consumersOf('MAIL_API_KEY', REGISTRY), { all: ['digest', 'oldHook', 'sendMail'], live: ['digest', 'sendMail'], frozen: ['oldHook'], critical: ['sendMail'] });
  assert.deepEqual(consumersOf('NOPE_KEY', REGISTRY).all, []);
  assert.deepEqual(consumersOf('MAIL_API_KEY', null).all, []);
});

// parity: renderPlan: kroky 1–4, jména funkcí, žádná hodnota tajemství ani z prostředí
test('renderPlan: steps 1-5, the function names, the frozen warning, placeholders for what the project does not know, no value (not even from the environment)', () => {
  process.env.MAIL_API_KEY = 'env-value-that-must-never-appear-0123456789';
  try {
    const text = renderPlan(parseRotationData(data(E({ provider: 'Mail Co', rotateAt: 'https://mail.example/keys', notes: 'full access' }))).secrets[0], { registry: REGISTRY, now: NOW }).join('\n');
    for (const step of ['1) Create the new value', '2) New version', '3) Redeploy the bound functions', '4) Disable the old version only after', '5) Record the date']) assert.ok(text.includes(step), step);
    assert.match(text, /live: digest, sendMail; critical: sendMail/);
    assert.match(text, /frozen \(1: oldHook\) keep the old version/);
    assert.match(text, /--project=<PROJECT_ID>/);
    assert.match(text, /state: MAIL_API_KEY: ok/);
    assert.match(text, /provider: Mail Co/);
    assert.match(text, /https:\/\/mail\.example\/keys/);
    assert.ok(!text.includes(process.env.MAIL_API_KEY));
    const filled = renderPlan(parseRotationData(data(E())).secrets[0], { registry: REGISTRY, project: 'acme-demo', region: 'europe-west3', now: NOW }).join('\n');
    assert.match(filled, /--project=acme-demo/);
    assert.match(filled, /--region=europe-west3/);
    assert.doesNotMatch(filled, /<PROJECT_ID>|<REGION>/);
  } finally { delete process.env.MAIL_API_KEY; }
});

// parity: renderPlan: neznámé jméno = chyba; vazba mimo katalog = nález
test('renderPlan: a mismatch between the data and the registry is a NOTE (bound without a binder / provider-only with binders); provider-only has no commands', () => {
  const bound = renderPlan(parseRotationData(data(E({ name: 'LONELY_KEY' }))).secrets[0], { registry: REGISTRY, now: NOW }).join('\n');
  assert.match(bound, /NOTE: the data says "bound", but no function of the registry binds this name/);
  const po = renderPlan(parseRotationData(data(E({ kind: 'provider-only' }))).secrets[0], { registry: REGISTRY, now: NOW }).join('\n');
  assert.match(po, /NOTE: the data says "provider-only", but 3 function\(s\)/);
  assert.doesNotMatch(po, /gcloud/);
  assert.match(po, /2\) Revoke the old value at the provider/);
  assert.doesNotMatch(renderPlan(parseRotationData(data(E())).secrets[0], { now: NOW }).join('\n'), /NOTE/, 'without a registry nothing is cross-checked');
});

test('renderTable: one row per secret with the number of bound functions', () => {
  const t = renderTable(evaluateRotation(data(E(), E({ name: 'OTHER_KEY', lastRotated: null })), NOW).statuses, REGISTRY);
  assert.equal(t.length, 4);
  assert.match(t[2], /^\| MAIL_API_KEY \| ok \| 2026-10-01 \| 90 \| 20 \| 3 \|$/);
  assert.match(t[3], /^\| OTHER_KEY \| no-date \| - \| 90 \| - \| 1 \|$/);
});

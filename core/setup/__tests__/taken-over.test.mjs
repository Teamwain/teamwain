// T94j (#965): `teamwain setup` installs everything, so it refuses a taken-over project and says the right way, whatever way it is started.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LANGUAGES, t } from '#core/i18n/index.mjs';
import { TAKEOVER_STAMP } from '#core/init/takeover-parts.mjs';
import { takeoverLost } from '#core/init/takeover-state.mjs';
import { runSetup, takeoverRefusal } from '../run.mjs';

const { main } = await import(pathToFileURL(join(import.meta.dirname, '..', '..', '..', 'bin', 'commands', 'setup.mjs')).href);
const CONFIG = 'teamwain.config.json';
const never = () => assert.fail('nothing may be asked, read or written');

function takenOver(takeover, language = 'en') {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-taken-')));
  writeFileSync(join(dir, CONFIG), JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/shop', language }, takeover }));
  return dir;
}

test('refused before anything is asked, checked or written, in the language of the project, with the right way', async () => {
  for (const language of LANGUAGES) for (const o of [{}, { plan: true }, { github: { yes: true, exec: never, confirm: never } }, { github: { ci: true, yes: true, exec: never } }]) {
    const dir = takenOver({ parts: ['checks'] }, language);
    const before = readFileSync(join(dir, CONFIG), 'utf8');
    const r = await runSetup({ raw: { repo: 'acme/shop' }, dir, env: {}, checkRepo: never, doctor: never, ...o });
    assert.deepEqual([r.code, r.lines[0]], [2, t('setup.run.takenOver', {}, language)]);
    assert.match(r.lines[1], /takeover\.parts.*merge.*`teamwain sync`.*TEAMWAIN_MERGE_ENABLED/s);
    assert.deepEqual([readdirSync(dir), readFileSync(join(dir, CONFIG), 'utf8')], [[CONFIG], before]);
  }
});

test('settings that are not valid count too: a typo must not open the way to the whole installation', async () => {
  for (const takeover of [{}, null, { parts: ['everything'] }]) assert.equal((await runSetup({ raw: {}, dir: takenOver(takeover), env: {}, checkRepo: never, doctor: never })).code, 2, JSON.stringify(takeover));
});

test('the command stops before the first question', async () => {
  const lines = [];
  const code = await main(['--dir', takenOver({})], { env: {}, deps: { io: { ask: never, close: () => {} } }, write: (l) => lines.push(l) });
  assert.deepEqual([code, lines[0]], [2, t('setup.run.takenOver', {}, 'en')]);
});

test('a repository made from the template (our workflows, no settings, no manifest) can be set up from a computer; the stamp of a takeover or settings without a manifest still stop it', () => {
  const call = 'jobs:\n  a:\n    uses: teamwain/teamwain/.github/workflows/teamwain-lib-pr-tests.yml@v0.4.0\n';
  const project = ({ stamp = false, settings = false }) => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-template-')));
    mkdirSync(join(dir, '.github', 'workflows'), { recursive: true });
    writeFileSync(join(dir, '.github', 'workflows', 'pr-tests.yml'), `${stamp ? `${TAKEOVER_STAMP}\n` : ''}${call}`);
    if (settings) writeFileSync(join(dir, CONFIG), JSON.stringify({ schemaVersion: 1, project: { repo: 'acme/shop' } }));
    return dir;
  };
  assert.equal(takeoverLost(project({})), null);
  assert.equal(takeoverRefusal(project({})), null);
  for (const [o, kind] of [[{ stamp: true }, 'lost'], [{ stamp: true, settings: true }, 'lost'], [{ settings: true }, 'unknown']]) {
    assert.equal(takeoverLost(project(o)), kind, JSON.stringify(o));
    assert.ok(takeoverRefusal(project(o))?.length, JSON.stringify(o));
  }
});

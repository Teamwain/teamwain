// T63b+c (#607): the rename table tovarna → Teamwain (core/rename/map.mjs) on the forms it has to handle.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renameText, renamePath, renameJsonValues, hasOldName, isKept, isProsePath, RENAME_TABLE } from '../map.mjs';

test('code forms: files, workflows, CLI, variables, labels, markers, state dir, placeholders', () => {
  const cases = [
    ['tovarna.config.json tovarna.slop.json schemas/tovarna.config.schema.json', 'teamwain.config.json teamwain.slop.json schemas/teamwain.config.schema.json'],
    ['uses: ./.github/workflows/tovarna-captain.yml', 'uses: ./.github/workflows/teamwain-captain.yml'],
    ['npx tovarna init && node bin/tovarna.mjs doctor', 'npx teamwain init && node bin/teamwain.mjs doctor'],
    ['${{ vars.TOVARNA_PROFILE }} secrets.TOVARNA_UNDO_TOKEN __TOVARNA_REF__ {TOVARNA}', '${{ vars.TEAMWAIN_PROFILE }} secrets.TEAMWAIN_UNDO_TOKEN __TEAMWAIN_REF__ {TEAMWAIN}'],
    ['labels: tovarna:idea, tovarna:ceka-na-info', 'labels: teamwain:idea, teamwain:ceka-na-info'],
    ['<!-- tovarna-profile v1 --> .tovarna/state/control.json', '<!-- teamwain-profile v1 --> .teamwain/state/control.json'],
    ['const tovarnaDir = defaultTovarnaDir(); CLOUD_TOVARNA_DIR', 'const teamwainDir = defaultTeamwainDir(); CLOUD_TEAMWAIN_DIR'],
    ['uses: moodal-sro/tovarna/actions/setup@v0 moodal-sro/tovarna-start', 'uses: teamwain/teamwain/actions/setup@v0 teamwain/teamwain-start'],
  ];
  for (const [from, to] of cases) assert.equal(renameText(from), to);
});

test('kept: the development and e2e repositories, upstream ids, the owner skill, the Czech adjective, Sponsors', () => {
  const kept = ['owner/tovarna-dev', 'tovarna-e2e', 'PmTovarnaBot', 'TOVARNA-REPA-1', 'tovarna-deploy-02', 'tovarna-recenze', 'tovární funkce', 'github.com/sponsors/moodal-sro'];
  for (const s of kept) assert.equal(renameText(s), s, s);
});

test('prose: the product name is „Teamwain“; commands and code spans stay lowercase; Czech forms are not declined', () => {
  assert.equal(renameText('Install tovarna. Run tovarna doctor or `cd tovarna`.', { prose: true }), 'Install Teamwain. Run teamwain doctor or `cd teamwain`.');
  assert.equal(renameText('Továrna běží, nastav továrnu, kód tovarny, v továrně', { prose: true }), 'Teamwain běží, nastav Teamwain, kód Teamwain, v Teamwain');
  assert.equal(renameText('Install tovarna.'), 'Install teamwain.', 'outside prose a bare word is the code form');
});

test('paths, history, prose files, JSON values only', () => {
  assert.equal(renamePath('.github/workflows/tovarna-ship-one.yml'), '.github/workflows/teamwain-ship-one.yml');
  assert.equal(renamePath('core/fixtures/project/.tovarna/state/control.json'), 'core/fixtures/project/.teamwain/state/control.json');
  assert.ok(isKept('docs/rozhodnuti/T24-audit-a.md') && isKept('CHANGELOG.md') && !isKept('docs/workflows.md'));
  assert.ok(isProsePath('README.md') && isProsePath('locales/cs/setup.json') && !isProsePath('core/x.mjs'));
  assert.deepEqual(renameJsonValues({ 'pm test with tovarna-ctl': 'our test with tovarna-ctl' }), { 'pm test with tovarna-ctl': 'our test with teamwain-ctl' });
  assert.ok(hasOldName('x TOVARNA_ROOT') && !hasOldName('owner/tovarna-dev'));
  assert.ok(RENAME_TABLE.length >= 7);
});

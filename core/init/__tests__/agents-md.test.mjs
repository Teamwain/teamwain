import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { agentsMd, stripFrontMatter } from '../agents-md.mjs';
import { cli, initIn, read, tmp, tree } from './helpers.mjs';

const TEMPLATES = join(import.meta.dirname, '..', '..', '..', 'templates');
// names of the source project, assembled from fragments so this file itself stays free of them
const FORBIDDEN = [/\{\{/, new RegExp('partner-?' + 'mood', 'i'), new RegExp('Fil' + 'HerCZ'), new RegExp('tele' + 'gram', 'i'), new RegExp('aif' + '-server'), new RegExp('europe-' + 'west1')];

describe('agent: claude | agents-md | both', () => {
  test('the default writes no AGENTS.md and the short config has no `agent` key', () => {
    const dir = tmp();
    assert.equal(initIn(dir).code, 0);
    assert.ok(!tree(dir).includes('AGENTS.md'));
    assert.ok(!('agent' in JSON.parse(read(dir, 'teamwain.config.json'))));
    assert.ok(tree(dir).some((p) => p.startsWith('.claude/rules/')));
  });
  test('agents-md: one AGENTS.md instead of `.claude/**`; the manifest tracks it; workflows are still installed', () => {
    const dir = tmp();
    const r = initIn(dir, '--agent', 'agents-md');
    assert.equal(r.code, 0, r.lines.join('\n'));
    const files = tree(dir);
    assert.ok(files.includes('AGENTS.md'));
    assert.ok(!files.some((p) => p.startsWith('.claude/')));
    assert.ok(files.some((p) => p.startsWith('.github/workflows/')));
    assert.ok(JSON.parse(read(dir, '.teamwain/manifest.json')).files['AGENTS.md'].sha256);
    assert.equal(JSON.parse(read(dir, 'teamwain.config.json')).agent, 'agents-md');
  });
  test('both: `.claude/**` and AGENTS.md', () => {
    const dir = tmp();
    assert.equal(initIn(dir, '--agent', 'both').code, 0);
    const files = tree(dir);
    assert.ok(files.includes('AGENTS.md') && files.includes('.claude/settings.json') && files.some((p) => p.startsWith('.claude/routines/')));
  });
  test('an unknown value is exit 2 and nothing is written', () => {
    const dir = tmp();
    assert.equal(initIn(dir, '--agent', 'cursor').code, 2);
    assert.deepEqual(tree(dir), []);
  });
});

describe('content of AGENTS.md', () => {
  const dir = tmp();
  initIn(dir, '--agent', 'both');
  const agents = read(dir, 'AGENTS.md');
  test('no placeholder, no product-specific fact', () => {
    for (const re of FORBIDDEN) assert.ok(!re.test(agents), String(re));
  });
  test('it is exactly the rules + routines of the `.claude` output, without front matter, rules first (T83c: beside Claude the routines are those of another AI)', () => {
    const other = tmp();
    initIn(other, '--sessions', 'agent-cli', '--agent', 'aider'); // an AI we cannot name: the same text in `.claude/routines`
    const rules = readdirSync(join(dir, '.claude', 'rules')).sort();
    const routines = readdirSync(join(dir, '.claude', 'routines')).sort();
    assert.ok(rules.length >= 4 && routines.length >= 8);
    for (const [from, kind, list] of [[dir, 'rules', rules], [other, 'routines', routines]]) {
      for (const f of list) assert.ok(agents.includes(stripFrontMatter(read(from, `.claude/${kind}/${f}`)).trim()), `${kind}/${f}`);
    }
    assert.ok(!/^paths:/m.test(agents) && !agents.includes('\n---\npaths:'));
    const order = [...rules.map((f) => `rule/${f}`), ...routines.map((f) => `routine/${f}`)].map((s) => agents.indexOf(`<!-- zdroj: ${s} -->`));
    assert.ok(order.every((x, i) => x >= 0 && (i === 0 || x > order[i - 1])), 'every source marker, in order');
  });
  test('the deploy rule is part of it only with the deploy adapter', () => {
    assert.ok(!agents.includes('rule/deploy-firebase.md'));
    const fb = tmp();
    assert.equal(initIn(fb, '--agent', 'agents-md', '--adapter-deploy', 'firebase').code, 0);
    assert.ok(read(fb, 'AGENTS.md').includes('rule/deploy-firebase.md'));
    for (const re of FORBIDDEN.slice(0, 5)) assert.ok(!re.test(read(fb, 'AGENTS.md')), String(re));
  });
  test('agentsMd is pure and stable (same entries → same text)', () => {
    const entries = [{ kind: 'rule', name: 'a.md', text: '---\npaths: []\n---\n# A\n' }, { kind: 'routine', name: 'b.md', text: '# B\n' }];
    assert.equal(agentsMd(entries), agentsMd(entries));
    assert.match(agentsMd(entries), /## Pravidla[\s\S]*# A[\s\S]*## Postupy[\s\S]*# B\n$/);
    assert.ok(!agentsMd(entries).includes('paths:'));
  });
});

describe('sync with AGENTS.md', () => {
  test('after init: in sync; a hand edit is a conflict, not an overwrite', () => {
    const dir = tmp();
    initIn(dir, '--agent', 'agents-md');
    assert.equal(cli('sync', '--check', '--dir', dir).code, 0);
    writeFileSync(join(dir, 'AGENTS.md'), 'my own\n');
    const r = cli('sync', '--dir', dir);
    assert.equal(r.code, 1);
    assert.equal(read(dir, 'AGENTS.md'), 'my own\n');
  });
  test('switching `agent` in the config: sync creates AGENTS.md and reports the `.claude` files as orphans (never deletes)', () => {
    const dir = tmp();
    initIn(dir);
    const cfg = JSON.parse(read(dir, 'teamwain.config.json'));
    writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ ...cfg, agent: 'agents-md' }, null, 2));
    const check = cli('sync', '--check', '--dir', dir);
    assert.equal(check.code, 1);
    assert.ok(check.lines.some((l) => l.includes('would create: AGENTS.md')));
    const r = cli('sync', '--dir', dir);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.ok(tree(dir).includes('AGENTS.md') && tree(dir).includes('.claude/settings.json'));
    assert.ok(r.lines.some((l) => l.startsWith('orphan: .claude/')));
  });
  test('every shipped routine template is part of AGENTS.md', () => {
    const dir = tmp();
    initIn(dir, '--agent', 'agents-md');
    const agents = read(dir, 'AGENTS.md');
    for (const f of readdirSync(join(TEMPLATES, 'cs', 'routines'))) assert.ok(agents.includes(`routine/${f} -->`), f);
  });
});

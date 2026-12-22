// T91 (#788): Claude reads the official documentation without asking - the allow list of the project settings and the project's own CLAUDE.md.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cli, initIn, read, tmp, tree } from '#core/init/__tests__/helpers.mjs';
import { entryOf } from '#core/init/manifest.mjs';
import { runSync } from '#core/init/sync.mjs';
import { adoptPlan, applyAdopt } from '#core/setup/adopt.mjs';
import { normalizeAnswers } from '#core/setup/answers.mjs';
import { checkDrift } from '#core/doctor/checks-config.mjs';
import { parseConflicts } from '../update-render.mjs';

const template = (name) => readFileSync(new URL(`../../../templates/${name}`, import.meta.url), 'utf8');
const HOSTS = ['docs.github.com', 'developers.cloudflare.com', 'code.claude.com', 'platform.claude.com'];
const ALLOW = HOSTS.map((h) => `WebFetch(domain:${h})`);
const sync = (dir, ...args) => cli('sync', '--dir', dir, ...args);

describe('trusted documentation (T91)', () => {
  test('settings.json allows exactly the four hosts: no bare WebFetch, no wildcard, no user content host, no Bash', () => {
    const { allow } = JSON.parse(template('settings.json')).permissions;
    assert.deepEqual(allow, ALLOW);
    for (const rule of allow) {
      assert.notEqual(rule, 'WebFetch');
      assert.doesNotMatch(rule, /\*|domain:(raw\.githubusercontent\.com|github\.com)\)|^Bash/);
    }
  });
  test('project-claude.md names the same hosts as the allow list and stays short', () => {
    const text = template('project-claude.md');
    assert.deepEqual([...text.matchAll(/https?:\/\/([^\s/)]+)/g)].map((m) => m[1]), HOSTS);
    assert.ok(text.trimEnd().split('\n').length <= 15);
  });
  test('a new project with Claude gets both files; without Claude it gets neither', () => {
    for (const agent of ['claude', 'both']) {
      const dir = tmp();
      assert.equal(initIn(dir, '--agent', agent).code, 0);
      assert.deepEqual(JSON.parse(read(dir, '.claude/settings.json')).permissions.allow, ALLOW);
      assert.equal(read(dir, 'CLAUDE.md'), template('project-claude.md'));
    }
    const dir = tmp();
    assert.equal(initIn(dir, '--agent', 'agents-md').code, 0);
    assert.ok(!tree(dir).includes('CLAUDE.md') && !tree(dir).includes('.claude/settings.json'));
  });
  test('an existing CLAUDE.md is kept by init and never reported by sync', () => {
    const dir = tmp();
    writeFileSync(join(dir, 'CLAUDE.md'), '# mine\n');
    const r = initIn(dir);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.ok(!('CLAUDE.md' in JSON.parse(read(dir, '.teamwain/manifest.json')).files));
    for (const args of [['--check'], []]) {
      const s = sync(dir, ...args);
      assert.equal(s.code, 0, s.lines.join('\n'));
      assert.doesNotMatch(s.lines.join('\n'), /CLAUDE\.md/);
      assert.equal(read(dir, 'CLAUDE.md'), '# mine\n');
    }
  });
  test('sync adds CLAUDE.md to a project installed before; once edited or removed it is the project\'s: nothing is reported', () => {
    const dir = tmp();
    assert.equal(initIn(dir).code, 0);
    const manifest = JSON.parse(read(dir, '.teamwain/manifest.json'));
    delete manifest.files['CLAUDE.md'];
    writeFileSync(join(dir, '.teamwain/manifest.json'), JSON.stringify(manifest));
    rmSync(join(dir, 'CLAUDE.md'));
    assert.equal(sync(dir).code, 0);
    assert.equal(read(dir, 'CLAUDE.md'), template('project-claude.md'));
    const silent = () => {
      for (const args of [['--check'], []]) {
        const s = sync(dir, ...args);
        assert.equal(s.code, 0, s.lines.join('\n'));
        assert.doesNotMatch(s.lines.join('\n'), /CLAUDE\.md/);
      }
      const report = runSync({ dir, check: true, lang: 'en' }); // what `doctor` reads
      assert.deepEqual(checkDrift({ sync: report, errors: {} }), []);
      assert.deepEqual(parseConflicts(report.lines), []); // what the update pull request reads
    };
    writeFileSync(join(dir, 'CLAUDE.md'), '# edited\n');
    silent();
    assert.equal(read(dir, 'CLAUDE.md'), '# edited\n');
    rmSync(join(dir, 'CLAUDE.md'));
    silent();
    assert.ok(!tree(dir).includes('CLAUDE.md'));
  });
  test('an unedited CLAUDE.md follows the template', () => {
    const dir = tmp();
    assert.equal(initIn(dir).code, 0);
    const old = '# CLAUDE.md of an older version\n';
    const manifest = JSON.parse(read(dir, '.teamwain/manifest.json'));
    manifest.files['CLAUDE.md'] = entryOf(old);
    writeFileSync(join(dir, '.teamwain/manifest.json'), JSON.stringify(manifest));
    writeFileSync(join(dir, 'CLAUDE.md'), old);
    assert.equal(sync(dir).code, 0);
    assert.equal(read(dir, 'CLAUDE.md'), template('project-claude.md'));
  });
  // `AGENTS.md` missing = a link that leads nowhere
  for (const [name, targetExists] of [['a link', true], ['a dangling link', false]]) {
    const linked = () => {
      const dir = tmp();
      if (targetExists) writeFileSync(join(dir, 'AGENTS.md'), '# agents\n');
      return dir;
    };
    const untouched = (dir) => {
      assert.ok(lstatSync(join(dir, 'CLAUDE.md')).isSymbolicLink());
      assert.equal(readlinkSync(join(dir, 'CLAUDE.md')), 'AGENTS.md');
      if (targetExists) assert.equal(read(dir, 'AGENTS.md'), '# agents\n');
      else assert.ok(!existsSync(join(dir, 'AGENTS.md')), 'nothing is written through the link');
    };
    const silent = (dir) => {
      for (const args of [['--check'], []]) {
        const s = sync(dir, ...args);
        assert.equal(s.code, 0, s.lines.join('\n'));
        assert.doesNotMatch(s.lines.join('\n'), /CLAUDE\.md/);
        untouched(dir);
      }
      assert.deepEqual(checkDrift({ sync: runSync({ dir, check: true, lang: 'en' }), errors: {} }), []);
    };
    test(`CLAUDE.md as ${name}: init keeps it and writes the rest; sync, sync --check and doctor are silent`, () => {
      const dir = linked();
      symlinkSync('AGENTS.md', join(dir, 'CLAUDE.md'));
      const r = initIn(dir);
      assert.equal(r.code, 0, r.lines.join('\n'));
      assert.ok(existsSync(join(dir, '.claude/settings.json')));
      untouched(dir);
      assert.ok(!('CLAUDE.md' in JSON.parse(read(dir, '.teamwain/manifest.json')).files));
      silent(dir);
    });
    test(`CLAUDE.md replaced by ${name} after init: the other files are still updated`, () => {
      const dir = linked();
      assert.equal(initIn(dir).code, 0);
      rmSync(join(dir, 'CLAUDE.md'), { force: true }); // next to an own AGENTS.md there is none
      symlinkSync('AGENTS.md', join(dir, 'CLAUDE.md'));
      rmSync(join(dir, '.claude/settings.json'));
      const manifest = JSON.parse(read(dir, '.teamwain/manifest.json'));
      delete manifest.files['.claude/settings.json'];
      writeFileSync(join(dir, '.teamwain/manifest.json'), JSON.stringify(manifest));
      assert.equal(sync(dir).code, 0);
      assert.ok(existsSync(join(dir, '.claude/settings.json')));
      silent(dir);
    });
    test(`setup of an existing project with CLAUDE.md as ${name} leaves the link alone`, () => {
      const dir = linked();
      symlinkSync('AGENTS.md', join(dir, 'CLAUDE.md'));
      const { answers } = normalizeAnswers({ repo: 'acme/demo', projectLanguage: 'en' });
      const p = adoptPlan({ root: dir, a: answers });
      assert.equal(p.error, undefined, p.error);
      assert.ok(!p.create.some((f) => f.path === 'CLAUDE.md') && !p.own.includes('CLAUDE.md'));
    });
  }
  // Claude Code reads AGENTS.md only without a CLAUDE.md, so none is created next to the project's own instructions
  for (const own of ['AGENTS.md', '.claude/AGENTS.md', '.claude/CLAUDE.md']) {
    const project = () => {
      const dir = tmp();
      mkdirSync(join(dir, '.claude'), { recursive: true });
      writeFileSync(join(dir, own), '# mine\n');
      return dir;
    };
    const untouched = (dir) => {
      assert.ok(!tree(dir).includes('CLAUDE.md'), 'no CLAUDE.md is created');
      assert.equal(read(dir, own), '# mine\n');
    };
    const stable = (dir) => {
      for (const args of [['--check'], [], ['--check']]) {
        const before = tree(dir);
        const s = sync(dir, ...args);
        assert.equal(s.code, 0, s.lines.join('\n'));
        assert.doesNotMatch(s.lines.join('\n'), /CLAUDE\.md/);
        assert.deepEqual(tree(dir), before);
        untouched(dir);
      }
    };
    test(`own ${own}: init creates no CLAUDE.md, later runs stay green and unchanged`, () => {
      const dir = project();
      const r = initIn(dir);
      assert.equal(r.code, 0, r.lines.join('\n'));
      untouched(dir);
      assert.ok(!('CLAUDE.md' in JSON.parse(read(dir, '.teamwain/manifest.json')).files));
      stable(dir);
    });
    test(`own ${own}: sync of an installed project without CLAUDE.md in the manifest creates none`, () => {
      const dir = tmp();
      assert.equal(initIn(dir).code, 0);
      rmSync(join(dir, 'CLAUDE.md'));
      const manifest = JSON.parse(read(dir, '.teamwain/manifest.json'));
      delete manifest.files['CLAUDE.md'];
      writeFileSync(join(dir, '.teamwain/manifest.json'), JSON.stringify(manifest));
      writeFileSync(join(dir, own), '# mine\n');
      stable(dir);
    });
    for (const agent of ['claude', 'both']) {
      test(`own ${own}: setup of an existing project (${agent}) creates no CLAUDE.md, a second run changes nothing`, () => {
        const dir = project();
        const { answers } = normalizeAnswers({ repo: 'acme/demo', projectLanguage: 'en' });
        const plan = () => adoptPlan({ root: dir, a: answers });
        if (agent === 'both') {
          const config = JSON.parse(template('teamwain.config.example.json'));
          config.project.repo = 'acme/demo';
          writeFileSync(join(dir, 'teamwain.config.json'), JSON.stringify({ ...config, agent }));
        }
        const p = plan();
        assert.equal(p.error, undefined, p.error);
        applyAdopt(dir, p);
        untouched(dir);
        assert.equal(plan().changed, false);
        stable(dir);
      });
    }
  }
  test('the AGENTS.md Teamwain generated does not stop CLAUDE.md; once edited it is the project\'s', () => {
    const dir = tmp();
    assert.equal(initIn(dir, '--agent', 'both').code, 0);
    const forget = () => {
      rmSync(join(dir, 'CLAUDE.md'), { force: true });
      const manifest = JSON.parse(read(dir, '.teamwain/manifest.json'));
      delete manifest.files['CLAUDE.md'];
      writeFileSync(join(dir, '.teamwain/manifest.json'), JSON.stringify(manifest));
    };
    forget();
    assert.equal(sync(dir).code, 0);
    assert.equal(read(dir, 'CLAUDE.md'), template('project-claude.md'));
    forget();
    writeFileSync(join(dir, 'AGENTS.md'), `${read(dir, 'AGENTS.md')}\n# my rule\n`);
    assert.equal(sync(dir).code, 1); // the edited AGENTS.md is a conflict, as before
    assert.ok(!tree(dir).includes('CLAUDE.md'));
  });
  test('a link at any other managed file still stops init and sync', () => {
    const dir = tmp();
    symlinkSync('AGENTS.md', join(dir, 'REVIEW.md'));
    const r = initIn(dir);
    assert.equal(r.code, 2, r.lines.join('\n'));
    assert.match(r.lines.join('\n'), /symlink on the path: REVIEW\.md/);
    const installed = tmp();
    assert.equal(initIn(installed).code, 0);
    rmSync(join(installed, '.claude/settings.json'));
    symlinkSync('elsewhere.json', join(installed, '.claude/settings.json'));
    for (const args of [['--check'], []]) {
      const s = sync(installed, ...args);
      assert.equal(s.code, 2, s.lines.join('\n'));
      assert.match(s.lines.join('\n'), /symlink on the path: \.claude\/settings\.json/);
    }
  });
});

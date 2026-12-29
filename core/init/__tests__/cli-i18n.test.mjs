// T7f (#194): usage, `init` and `sync` messages come from the `cli` catalog: en = the former text verbatim, cs = the translation.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cli, initIn, tmp } from './helpers.mjs';
import { missingKeys, resetMissing } from '#core/i18n/index.mjs';

const { run } = await import(new URL('../../../bin/teamwain.mjs', import.meta.url)); // computed URL: a core file must not import from outside core (coupling gate)
const text = (r) => r.lines.join('\n');
const sync = (dir, ...extra) => cli('sync', '--dir', dir, ...extra);

describe('usage and option errors', () => {
  test('en is the default; --language cs switches the header, the flag syntax is the same', () => {
    const en = cli();
    const cs = cli('--language', 'cs');
    assert.equal(en.code, 2);
    assert.match(en.lines[0], /^usage:\n {2}teamwain init --repo owner\/name/);
    assert.match(cs.lines[0], /^použití:\n {2}teamwain init --repo owner\/name/);
    assert.equal(en.lines[0].split('\n').slice(1).join('\n'), cs.lines[0].split('\n').slice(1).join('\n'));
  });
  test('an option that does not belong to the command is explained in both languages', () => {
    assert.match(text(cli('sync', '--repo', 'a/b')), /^option not valid for sync: --repo/);
    assert.match(text(cli('sync', '--repo', 'a/b', '--language', 'cs')), /^volba neplatí pro sync: --repo/m);
  });
});

describe('init', () => {
  test('en: header, create, keep, next and attention lines are the former text', () => {
    const dir = tmp();
    const r = initIn(dir, '--adapter-deploy', 'command', '--chat');
    assert.equal(r.code, 0, text(r));
    assert.match(r.lines[0], /^init: .* \(deploy adapter: command, ref v/);
    assert.ok(r.lines.includes('  create teamwain.config.json'), text(r));
    assert.match(text(r), /next: edit teamwain\.config\.json .*docs\/zacatek\.md has the 10 steps\./);
    assert.match(text(r), /chat: the Chat layer is in \.teamwain\/chat\//);
    assert.match(text(r), /attention: teamwain\.config\.json holds PLACEHOLDERS for the `command` deploy adapter/);
  });
  test('cs: the same lines in Czech (dry run, a real run, a refused second run)', () => {
    const dir = tmp();
    const dry = initIn(dir, '--language', 'cs', '--dry-run');
    assert.match(dry.lines[0], /^plán \(nanečisto\): .* \(adaptér nasazení: none, ref v/);
    assert.ok(dry.lines.includes('  vytvořilo by se teamwain.config.json'), text(dry));
    const r = initIn(dir, '--language', 'cs', '--agent', 'both', '--dispatch', 'actions', '--sessions', 'copilot');
    assert.equal(r.code, 0, text(r));
    assert.match(r.lines[0], /^init: .* \(adaptér nasazení: none, agent: both, ref v/);
    assert.ok(r.lines.includes('  vytvořit teamwain.config.json'), text(r));
    assert.match(text(r), /dál: upravte teamwain\.config\.json/);
    assert.match(text(r), /pozor: tik Dispečera běží z GitHub Actions/);
    assert.match(text(r), /pozor: sessions běží na cloudovém agentovi GitHub Copilot/);
    const again = initIn(dir, '--language', 'cs');
    assert.equal(again.code, 1);
    assert.match(again.lines[0], /^konflikt: .* už existuje \(init nikdy nepřepisuje; použijte `teamwain sync`\)/);
    assert.equal(again.lines.at(-1), 'nic nebylo zapsáno');
  });
  test('cs: a kept starter file is reported in Czech, in en in English', () => {
    const dir = tmp();
    execFileSync('mkdir', ['-p', join(dir, 'deploy')]);
    writeFileSync(join(dir, 'deploy/work-queue.json'), '{}\n');
    assert.match(text(initIn(dir, '--language', 'cs', '--dry-run')), /ponecháno deploy\/work-queue\.json \(existuje: vaše data/);
    assert.match(text(initIn(dir, '--dry-run')), /keep deploy\/work-queue\.json \(exists: your data, not touched, not tracked by sync\)/);
  });
  test('every attention line has an en and a cs text (no catalog key is missing at runtime)', () => {
    resetMissing();
    for (const lang of ['en', 'cs']) {
      for (const extra of [['--adapter-deploy', 'firebase'], ['--adapter-deploy', 'command'], ['--sessions', 'codex'], ['--sessions', 'agent-cli', '--agent', 'aider'], ['--sessions', 'agent-cli', '--agent', 'codex'], ['--dispatch', 'server'], ['--notify', 'webhook', '--format', 'slack'], ['--sessions', 'copilot']]) {
        const r = initIn(tmp(), '--language', lang, '--dry-run', ...extra); // dry run prints only the header; the real run prints the attention lines
        assert.equal(r.code, 0, text(r));
        const real = initIn(tmp(), '--language', lang, ...extra);
        assert.equal(real.code, 0, text(real));
        assert.ok(real.lines.some((l) => l.startsWith(lang === 'cs' ? 'pozor:' : 'attention:')), `${lang} ${extra.join(' ')}\n${text(real)}`);
        assert.ok(!real.lines.some((l) => l.startsWith(lang === 'cs' ? 'attention:' : 'pozor:')));
      }
    }
    assert.deepEqual(missingKeys(), []);
  });
});

describe('sync', () => {
  const CAPTAIN = '.github/workflows/teamwain-captain.yml';
  test('en project: summary, would update, conflict', () => {
    const dir = tmp();
    assert.equal(initIn(dir).code, 0);
    assert.match(sync(dir, '--check').lines.at(-1), /^sync --check: \d+ files, 0 to change, 0 conflict\(s\)$/);
    assert.match(text(sync(dir, '--check', '--ref', 'v9.9.9')), /would update: \.github\/workflows\/teamwain-captain\.yml/);
    writeFileSync(join(dir, CAPTAIN), `${readFileSync(join(dir, CAPTAIN), 'utf8')}# local edit\n`);
    const r = sync(dir, '--ref', 'v9.9.9');
    assert.equal(r.code, 1);
    assert.match(text(r), /conflict: \.github\/workflows\/teamwain-captain\.yml was changed in the project and differs from the template \(not touched\)/);
    assert.match(r.lines.at(-1), /^sync: \d+ files, \d+ changed, 1 conflict\(s\)$/);
  });
  test('cs project (language read from the config): the same reports in Czech; exit codes unchanged', () => {
    const dir = tmp();
    assert.equal(initIn(dir, '--language', 'cs').code, 0);
    assert.match(sync(dir, '--check').lines.at(-1), /^sync --check: \d+ souborů, 0 ke změně, 0 konfliktů$/);
    assert.match(text(sync(dir, '--check', '--ref', 'v9.9.9')), /aktualizovalo by se: \.github\/workflows\/teamwain-captain\.yml/);
    writeFileSync(join(dir, CAPTAIN), `${readFileSync(join(dir, CAPTAIN), 'utf8')}# local edit\n`);
    const r = sync(dir, '--ref', 'v9.9.9');
    assert.equal(r.code, 1);
    assert.match(text(r), /konflikt: \.github\/workflows\/teamwain-captain\.yml byl v projektu změněn a liší se od šablony \(nedotčeno\)/);
    assert.match(r.lines.at(-1), /^sync: \d+ souborů, \d+ změněno, 1 konfliktů$/);
    assert.match(text(sync(dir, '--ref', 'v9.9.9', '--check')), /konflikt:/);
  });
  test('a config without project.language (an existing project) reads as cs', () => {
    const dir = tmp();
    assert.equal(initIn(dir, '--language', 'en').code, 0);
    const f = join(dir, 'teamwain.config.json');
    const cfg = JSON.parse(readFileSync(f, 'utf8'));
    delete cfg.project.language;
    writeFileSync(f, `${JSON.stringify(cfg, null, 2)}\n`);
    assert.match(sync(dir, '--check').lines.at(-1), /souborů/);
  });
});

describe('fresh install in cs', () => {
  test('init -> doctor has no error -> sync --check is clean, all in cs', async () => {
    const dir = tmp();
    execFileSync('git', ['init', '-q', dir]);
    const r = await run(['init', '--dir', dir, '--repo', 'acme/demo', '--owner', 'acme', '--adapter-deploy', 'none', '--sessions', 'claude-routines', '--dispatch', 'manual', '--language', 'cs'], { env: {} });
    assert.equal(r.code, 0, text(r));
    assert.match(text(r), /jazyk projektu: cs/);
    const d = await run(['doctor', '--dir', dir], { env: {} });
    assert.equal(d.code, 0, text(d));
    assert.ok(!d.lines.some((l) => l.includes('✗')), text(d));
    const s = await run(['sync', '--dir', dir, '--check'], { env: {} });
    assert.equal(s.code, 0, text(s));
    assert.match(s.lines.at(-1), / 0 ke změně, 0 konfliktů$/);
    assert.deepEqual(missingKeys(), []);
  });
});

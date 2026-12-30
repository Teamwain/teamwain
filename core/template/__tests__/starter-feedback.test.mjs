// T54 (#549): the "I want a change" button of the web starter: the link logic (own starter tests, mutations), the UI wiring, texts in en/cs/de and the factory switch `app.feedbackButton: false`.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { STARTER_WEB_DIR, planStarterWrites, starterWebFiles } from '../starter-web.mjs';

const CORE = join(STARTER_WEB_DIR, 'src', 'core');
const read = (rel) => readFileSync(join(STARTER_WEB_DIR, rel), 'utf8');
// A child `node --test` started from inside a test run stays silent when it inherits the parent's test context.
const childEnv = () => { const { NODE_TEST_CONTEXT, ...rest } = process.env; return { ...rest, NODE_NO_WARNINGS: '1' }; };
const runTests = (dir) => execFileSync(process.execPath, ['--test', '--experimental-strip-types', 'src/core/feedback.test.ts'], { cwd: dir, encoding: 'utf8', env: childEnv() });
const text = (f) => Buffer.from(f.data).toString('utf8');

describe('feedback link (T54)', () => {
  test('the starter has its own tests of the link and they are green', () => {
    assert.match(runTests(STARTER_WEB_DIR), /# fail 0/);
  });

  test('mutation: switching a protection off makes the starter test fail', () => {
    const dir = mkdtempSync(join(tmpdir(), 'teamwain-t54-'));
    try {
      mkdirSync(join(dir, 'src', 'core'), { recursive: true });
      for (const f of ['error-report.ts']) writeFileSync(join(dir, 'src/core', f), readFileSync(join(CORE, f)));
      writeFileSync(join(dir, 'src/core/feedback.test.ts'), readFileSync(join(CORE, 'feedback.test.ts')));
      const src = readFileSync(join(CORE, 'feedback.ts'), 'utf8');
      const mutants = {
        'no encoding': src.replace('encodeURIComponent(v)', 'v'),
        'no length limit': src.replace('if (link.length <= FEEDBACK_LIMITS.urlMax || screen === \'\') return link;', 'return link;'),
        'any repository accepted': src.replace("const clean = cleanRepo(repo);\n  if (!clean) return '';", 'const clean = String(repo);'),
        'wrong label': src.replace("labels: 'teamwain:idea'", "labels: 'teamwain:bug'"),
        'a typo switches the button off': src.replace('setting !== false', "setting === true"),
        'address kept with query': src.replace('safeUrl(input.url)', 'String(input.url)'),
      };
      for (const [name, mutated] of Object.entries(mutants)) {
        assert.notEqual(mutated, src, `${name}: the mutation did not change the file`);
        writeFileSync(join(dir, 'src/core/feedback.ts'), mutated);
        assert.throws(() => runTests(dir), undefined, `${name}: the starter test stayed green`);
      }
      writeFileSync(join(dir, 'src/core/feedback.ts'), src);
      assert.match(runTests(dir), /# fail 0/, 'the unmodified file is green in the same setup');
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('the link points to the idea form that teamwain writes (name and label), and the form field id matches', () => {
    const src = readFileSync(join(CORE, 'feedback.ts'), 'utf8');
    const form = readFileSync(join(STARTER_WEB_DIR, '..', '..', 'template-repo', 'new-idea.en.yml'), 'utf8');
    assert.ok(src.includes("template: 'new-idea.yml'") && src.includes("labels: 'teamwain:idea'") && src.includes("field: 'idea'"));
    assert.match(form, /id: idea\b/);
    assert.match(form, /__IDEA_LABEL__/);
  });
});

describe('feedback button in the starter (T54)', () => {
  test('wired in main.tsx next to the error gate (every profile), no network call, no token, nothing but links', () => {
    assert.match(read('src/main.tsx'), /<ErrorGate><App \/><\/ErrorGate><FeedbackButton \/>/);
    const ui = read('src/ui/FeedbackButton.tsx');
    assert.match(ui, /rel="noopener noreferrer"/);
    assert.doesNotMatch(ui, /fetch\(|XMLHttpRequest|sendBeacon/);
    assert.doesNotMatch(read('src/core/feedback.ts'), /fetch\(|XMLHttpRequest|sendBeacon|token['"]?\s*[:=]\s*['"]\w/i);
  });

  test('the button is on by default, uses design tokens only (no colour written in the style)', () => {
    assert.match(read('src/ui/config.ts'), /export const FEEDBACK_BUTTON = true;/);
    const css = read('src/ui/style.css');
    const rule = css.split('\n').filter((l) => l.startsWith('.feedback-button')).join('\n');
    assert.match(rule, /var\(--color-primary\)/);
    assert.doesNotMatch(rule, /#[0-9a-fA-F]{3,8}\b|rgba?\(/);
  });

  test('texts exist in en, cs and de (the key sets of the three languages are checked by the starter test)', () => {
    const script = "import('./src/ui/texts.ts').then((m) => console.log(JSON.stringify(Object.fromEntries(Object.entries(m.TEXTS).map(([k, v]) => [k, [v.feedback, v.feedbackHint]])))))";
    const out = JSON.parse(execFileSync(process.execPath, ['--experimental-strip-types', '-e', script], { cwd: STARTER_WEB_DIR, encoding: 'utf8', env: childEnv() }));
    assert.deepEqual(Object.keys(out).sort(), ['cs', 'de', 'en']);
    for (const pair of Object.values(out)) for (const s of pair) assert.ok(typeof s === 'string' && s.length > 3);
    assert.equal(out.cs[0], 'Chci změnu');
    assert.notEqual(out.en[0], out.cs[0]);
    assert.notEqual(out.de[0], out.en[0]);
  });

  test('READMEs of the starter mention the button and the switch in all three languages', () => {
    for (const lang of ['en', 'cs', 'de']) assert.match(read(`README.${lang}.md`), /FEEDBACK_BUTTON = false/, lang);
  });
});

describe('factory switch app.feedbackButton (T54)', () => {
  test('default and `true` keep the button, `false` writes FEEDBACK_BUTTON = false (every profile), other files are byte-identical', () => {
    const base = starterWebFiles({ appName: 'Nákupy' });
    for (const v of [undefined, true, null, 'false', 0]) assert.match(text(starterWebFiles({ appName: 'Nákupy', feedbackButton: v }).get('src/ui/config.ts')), /FEEDBACK_BUTTON = true;/, String(v));
    for (const profile of [undefined, 'web-auth']) {
      const off = starterWebFiles({ appName: 'Nákupy', profile, feedbackButton: false });
      const on = starterWebFiles({ appName: 'Nákupy', profile });
      assert.match(text(off.get('src/ui/config.ts')), /FEEDBACK_BUTTON = false;/);
      assert.equal(text(off.get('src/ui/config.ts')), text(on.get('src/ui/config.ts')).replace('FEEDBACK_BUTTON = true;', 'FEEDBACK_BUTTON = false;'));
      for (const [rel, f] of on) if (rel !== 'src/ui/config.ts') assert.deepEqual(Buffer.from(off.get(rel).data), Buffer.from(f.data), rel);
    }
    assert.match(text(base.get('src/ui/config.ts')), /FEEDBACK_BUTTON = true;/);
  });

  test('the bootstrap plan passes the switch through', () => {
    const root = mkdtempSync(join(tmpdir(), 'teamwain-t54-plan-'));
    try {
      const lockfile = () => '{}';
      const off = planStarterWrites({ root, appName: 'X', feedbackButton: false, lockfile });
      assert.match(text(off.files.get('src/ui/config.ts')), /FEEDBACK_BUTTON = false;/);
      const on = planStarterWrites({ root, appName: 'X', lockfile });
      assert.match(text(on.files.get('src/ui/config.ts')), /FEEDBACK_BUTTON = true;/);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });
});

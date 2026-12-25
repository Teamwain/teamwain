// T14c (#317): the advisor in the template: the prompt (cs/en/de) agrees with the catalog and the validator, the form field `advisor`, and the bootstrap OFFLINE
// (the pattern of bootstrap-sim.test.mjs): an `app` section in the config of the new repository, the quoted summary, the first task from `firstWin`, and the cases that must change nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LANGUAGES, t } from '#core/i18n/index.mjs';
import { runDoctor } from '#core/doctor/run.mjs';
import { runSync } from '#core/init/sync.mjs';
import { runSetupCi } from '#core/setup/ci.mjs';
import { ADVISOR_KEY, EMPTY_RESPONSE, formLabel, parseIssueForm } from '#core/setup/issue-form.mjs';
import { DATE, fakeGithub } from '#core/setup/__tests__/fake-gh.mjs';
import { IDEA_LABEL } from '#core/human/constants.mjs';
import {
  AUDIENCES, BLOCK_MARKER, BUDGETS, DATA_MODES, DEVICES, DISTRIBUTIONS, EXPERIENCES, HAS_KEYS, KINDS, LIMITS, NATIVE_FEATURES, OFFLINE_MODES, PROFILE_IDS, RESULT_SCHEMA, VISIBILITIES,
} from '#core/profiles/catalog.mjs';
import { extractBlock, parseAdvisorResult, validateResult } from '#core/profiles/advisor-result.mjs';
import { TEAMWAIN_ROOT } from '#core/init/plan.mjs';
import { buildTemplate } from '../build.mjs';
import { FIRST_WIN_MARK, quoteText } from '../advisor.mjs';
import { startForm } from '../form.mjs';
import { TEMPLATE_FORM_KEYS } from '../profile.mjs';

const TOKEN = `${'ghs'}_${'FAKE-INSTALLATION-TOKEN-0123456789'}`; // assembled, so no scanner takes the fixture for a real token
const YES = { en: 'yes', cs: 'ano', de: 'ja' };
const promptOf = (lang) => readFileSync(join(TEAMWAIN_ROOT, 'templates', 'advisor', `prompt.${lang}.md`), 'utf8');

const PARAMS = { audience: 'family', devices: ['ipad'], distribution: 'link', data: 'none', offline: 'read', visibility: 'public', has: { mac: false, appleDev: false, googlePlay: false }, budget: '0', native: [], unknown: 0 };
const block = (o = {}) => `Hotovo, doporučuji webovou appku.\n\n${BLOCK_MARKER}\n\`\`\`json\n${JSON.stringify({ schema: RESULT_SCHEMA, profile: 'web-pwa', params: PARAMS, appName: 'Nákupy', firstWin: 'Seznam nákupu funguje na iPadu', why: 'Jedno zařízení.', ...o }, null, 2)}\n\`\`\`\n`;

for (const lang of LANGUAGES) {
  test(`(${lang}) the advisor prompt: its example is a valid result, it names every profile and every value of the catalog, and pasted by mistake it is NOT taken for a result`, () => {
    const text = promptOf(lang);
    const fence = /```json\n([\s\S]*?)\n```/.exec(text);
    assert.ok(fence, 'the prompt has a json example');
    const v = validateResult(JSON.parse(fence[1]));
    assert.deepEqual(v.errors, []);
    assert.equal(parseAdvisorResult(`${BLOCK_MARKER}\n\`\`\`json\n${fence[1]}\n\`\`\``).ok, true);
    assert.equal(extractBlock(text).errors?.[0]?.code, 'no-block', 'the whole prompt pasted into the field must not parse');
    for (const id of PROFILE_IDS) assert.ok(text.includes(`\`${id}\``), `profile ${id}`);
    for (const word of [...AUDIENCES, ...DEVICES, ...DISTRIBUTIONS, ...DATA_MODES, ...OFFLINE_MODES, ...VISIBILITIES, ...BUDGETS, ...NATIVE_FEATURES, ...HAS_KEYS, ...EXPERIENCES, ...KINDS, 'sameUi']) assert.ok(text.includes(`\`${word}\``), `value ${word}`);
    for (const x of [RESULT_SCHEMA, BLOCK_MARKER, String(LIMITS.appNameMax), String(LIMITS.textMax), 'R3', 'R4', 'R5', 'R6', 'R8']) assert.ok(text.includes(x), x);
    // T48a (#545): native profiles stay in the catalog but the advisor never recommends them to a beginner; R1, R2 and R7 are gone, R3 leads to the web app
    const nativeLine = text.split('\n').find((l) => l.startsWith('- `expo`'));
    assert.ok(nativeLine && /NIKDY|NEVER|NIE/.test(nativeLine), 'T48a: the native profile line forbids recommending them');
    for (const gone of ['R1', 'R2', 'R7']) assert.ok(!new RegExp(`^- ${gone}:`, 'm').test(text), `T48a: rule ${gone} is not in the prompt`);
    const r3 = text.split('\n').find((l) => l.startsWith('- R3:'));
    assert.match(r3, /-> `web-pwa`/, 'T48a: R3 leads to the web app');
    assert.doesNotMatch(text, /^- R[0-9]:[^\n]*-> `(expo|flutter|android-kotlin|ios-swift)`/m, 'T48a: no rule leads to a native profile');
    assert.ok(text.includes(t('profiles.note.storeLater', {}, lang)), 'T48a: the one sentence for "an app on my phone" is the same text as the hint');
    assert.match(text.split('\n').find((l) => l.startsWith('- `why`')), /(zdarma, bez účtů, hned|free, no accounts, right away|kostenlos, ohne Konten, sofort)/, 'T48a: why of web-pwa always says free, no accounts, right away');
    assert.match(JSON.parse(fence[1]).params.experience, /^(none|web|flutter|kotlin|swift|other)$/, 'the example carries the new params');
    assert.equal(typeof JSON.parse(fence[1]).params.sameUi, 'boolean');
    const pythonLine = text.split('\n').find((l) => l.startsWith('- `python-data`'));
    assert.ok(pythonLine, 'the Python profile line');
    assert.doesNotMatch(pythonLine, /NOT AVAILABLE|NENÍ K DISPOZICI|NICHT VERFÜGBAR/, 'T17d: python-data is recommendable (phase 1, the starter exists)');
    assert.match(pythonLine, /R8/, 'T17d: the line names the rule that leads to Python');
    assert.match(text.split('\n').find((l) => l.startsWith('- R8')), /-> `python-data`\./, 'T17d: R8 leads to python-data itself, not to "web-pwa meanwhile"');
    assert.doesNotMatch(text, /(planned for later|plánuje na později|für später geplant)[^\n]*(Python|python)|(Python|python)[^\n]*(planned for later|plánuje na později|für später geplant)/, 'T17d: no "Python is planned for later" left');
    assert.ok(KINDS.includes(JSON.parse(fence[1]).params.kind), 'the example carries kind');
  });

  test(`(${lang}) the template README links the advisor prompt in all three languages`, () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-t14c-')));
    assert.equal(buildTemplate({ out: dir, lang, ref: 'v9.9.9' }).code, 0);
    for (const readme of readdirSync(dir).filter((f) => /^README(\.\w+)?\.md$/.test(f))) {
      const text = readFileSync(join(dir, readme), 'utf8');
      for (const l of LANGUAGES) assert.ok(text.includes(`/blob/v9.9.9/templates/advisor/prompt.${l}.md`), `${readme} -> prompt.${l}`);
    }
  });

  test(`(${lang}) the form of the template: the advisor field is the LAST one, optional, a textarea; its label is read back`, () => {
    const form = startForm(lang);
    const ids = [...form.matchAll(/^ {4}id: (\S+)$/gm)].map((m) => m[1]);
    assert.deepEqual(ids, [...TEMPLATE_FORM_KEYS]);
    assert.equal(ids.at(-1), ADVISOR_KEY);
    const tail = form.slice(form.indexOf('  - type: textarea'));
    assert.match(tail, new RegExp(`id: ${ADVISOR_KEY}`));
    assert.match(tail, /required: false/);
  });
}

test('parseIssueForm: the advisor text is returned whole (several lines, a markdown heading inside it is text), empty = "", no field = undefined', () => {
  const body = (adv) => `### ${formLabel('projectLanguage', 'en')}\n\nen\n\n### ${formLabel(ADVISOR_KEY, 'en')}\n\n${adv}`;
  const text = `Intro\n\n### Summary\nsome words\n\n${BLOCK_MARKER}\n\`\`\`json\n{}\n\`\`\``;
  const p = parseIssueForm(body(text));
  assert.deepEqual(p.errors, []);
  assert.equal(p.advisor, text);
  assert.equal(parseIssueForm(body(EMPTY_RESPONSE)).advisor, '');
  assert.equal(parseIssueForm(`### ${formLabel('projectLanguage', 'en')}\n\nen`).advisor, undefined);
  assert.ok(parseIssueForm(`${body('x')}\n\n### Unknown section\n\ny`).advisor?.includes('### Unknown section'), 'a heading after the advisor field belongs to it (the field is the last one)');
  const bad = parseIssueForm(`### Unknown first\n\nz\n\n${body('x')}`);
  assert.deepEqual(bad.errors, [], 'T50g: an unknown section BEFORE the field is ignored (warning), the field is still read');
  assert.ok(bad.warnings.some((e) => /unknown section/.test(e)));
  assert.equal(bad.advisor, 'x');
});

test('quoteText: one line, no mention, no issue reference, no link, no HTML, no markdown that could end the quote', () => {
  const q = quoteText('Hi @octocat see #12 at https://evil.example/x?a=1&b=2 <img src=x onerror=1> [a](b) **bold** `code` ![i](j) | | ~~x~~ \\');
  assert.ok(q.startsWith('> ') && !q.includes('\n'));
  for (const bad of ['@', '#12', '://', '<', '>img', '](', '**', '`']) assert.ok(!q.slice(2).replace(/&#(64|35|58);/g, '').replace(/\\./g, '').includes(bad), `no raw ${bad}: ${q}`);
  assert.ok(q.includes('&#64;octocat') && q.includes('&#35;12') && q.includes('https&#58;//evil.example'));
  assert.equal(quoteText('plain words 123'), '> plain words 123');
});

/** The bootstrap with the advisor text in the form (the pattern of bootstrap-sim.test.mjs). */
async function run(lang, advisor, { issues = [], refuseIdea = false } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-t14c-boot-')));
  assert.equal(buildTemplate({ out: dir, lang }).code, 0);
  const body = TEMPLATE_FORM_KEYS.map((k) => `### ${formLabel(k, lang)}\n\n${{ projectLanguage: lang, approvers: EMPTY_RESPONSE, trialIssue: YES[lang], design: 'none', designDetail: EMPTY_RESPONSE, advisor }[k]}`).join('\n\n');
  const f = fakeGithub({ users: { acme: 11 }, issues: [{ number: 1, state: 'open', title: 'start', author_association: 'OWNER', body, labels: [] }, ...issues], forbidden: [/\/rulesets$/] });
  const doctor = async (o) => (o.online ? { code: 0, lines: [], findings: [] } : runDoctor(o));
  const r = await runSetupCi({ issue: 1, dir, env: { GH_TOKEN: TOKEN, GITHUB_REPOSITORY: 'acme/demo' }, exec: refuseIdea ? (cmd, args, o) => (o?.input?.includes(FIRST_WIN_MARK) && args.some((x) => /\/issues$/.test(x)) ? { status: 1, stdout: '', stderr: 'HTTP 403' } : f.exec(cmd, args, o)) : f.exec, doctor, date: DATE });
  const comments = (f.st.comments ?? []).map((c) => c.body ?? '').join('\n');
  const cfgFile = join(dir, 'teamwain.config.json');
  const cfg = existsSync(cfgFile) ? JSON.parse(readFileSync(cfgFile, 'utf8')) : null;
  const ideas = f.st.issues.filter((i) => (i.labels ?? []).includes(IDEA_LABEL));
  return { dir, r, f, comments, cfg, ideas };
}


/** T50g: the template tick has NO schedule; a project on the `routines-api` path gets the cron from its first `teamwain sync` (a clean update, not a conflict). Until then `sync --check` shows exactly that and nothing else. */
const tickCronComesWithSync = (dir) => {
  const check = runSync({ dir, check: true });
  const text = check.lines.join('\n');
  assert.equal(check.code, 1, text);
  assert.doesNotMatch(text, /^(conflict|konflikt):/im, text);
  assert.deepEqual([...new Set([...text.matchAll(/\.github\/workflows\/[\w.-]+/g)].map((m) => m[0]))], ['.github/workflows/dispatch-tick.yml'], text);
  const applied = runSync({ dir });
  assert.equal(applied.code, 0, applied.lines.join('\n'));
  assert.match(readFileSync(join(dir, '.github', 'workflows', 'dispatch-tick.yml'), 'utf8'), /schedule:\n\s+- cron: '\*\/15 \* \* \* \*'/);
  const after = runSync({ dir, check: true });
  assert.equal(after.code, 0, after.lines.join('\n'));
};

test('a valid result: `app` in the config of the new repository, the first `sync` only adds the tick schedule (T50g), the summary and ONE first task as an idea; a second run adds nothing', async () => {
  const { dir, r, comments, cfg, ideas, f } = await run('cs', block());
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.deepEqual(cfg.app, { profile: 'web-pwa' });
  tickCronComesWithSync(dir);
  assert.match(comments, /Co stavíš \(podle poradce\)/);
  assert.match(comments, /Nákupy/);
  assert.match(comments, /Seznam nákupu funguje na iPadu/);
  assert.equal(ideas.length, 1);
  assert.ok(ideas[0].body.startsWith(FIRST_WIN_MARK));
  assert.ok(ideas[0].body.includes('> Seznam nákupu funguje na iPadu'));
  assert.deepEqual(ideas[0].labels, [IDEA_LABEL]);
  assert.match(ideas[0].title, /^Nápad: Nákupy$/);
  assert.match(comments, new RegExp(`github.com/acme/demo/issues/${ideas[0].number}`));
  // second run: the issue is found by its mark, nothing is created twice
  const again = await runSetupCi({ issue: 1, dir, env: { GH_TOKEN: TOKEN, GITHUB_REPOSITORY: 'acme/demo' }, exec: f.exec, doctor: async (o) => (o.online ? { code: 0, lines: [], findings: [] } : runDoctor(o)), date: DATE });
  assert.equal(again.code, 0, again.lines.join('\n'));
  assert.equal(f.st.issues.filter((i) => (i.labels ?? []).includes(IDEA_LABEL)).length, 1);
});

test('an empty field or a form without it: today\'s behaviour (no `app` section, no first task, no advisor text in the comment)', async () => {
  {
    const { r, comments, cfg, ideas } = await run('en', EMPTY_RESPONSE);
    assert.equal(r.code, 0, r.lines.join('\n'));
    assert.ok(!('app' in cfg));
    assert.equal(ideas.length, 0);
    assert.ok(!comments.includes(t('setup.ci.advisorHeader', {}, 'en')), 'no advisor section');
  }
});

test('an unreadable result stops BEFORE anything is written and says how to fix it (edit the issue or empty the field)', async () => {
  for (const text of ['just some words', block({ schema: 'teamwain-profile/2' }), block({ profile: 'rm -rf' }), block({ appName: '../../etc' }), `${block()}\n${block()}`]) {
    const { r, comments, dir, ideas } = await run('en', text);
    assert.equal(r.code, 2, r.lines.join('\n'));
    assert.ok(!existsSync(join(dir, 'teamwain.config.json')), 'no config');
    assert.equal(ideas.length, 0);
    assert.match(comments, /advisor result could not be read/i);
    assert.ok(!comments.includes('rm -rf') && !comments.includes('../../etc'), 'the bad value is never echoed');
  }
});

test('"I do not know" leads to `unsure`: config `web-pwa` + `undecided`; a claim that the rules do not support gives the SIMPLER profile and says so (D3)', async () => {
  const a = await run('en', block({ profile: 'unsure', params: { ...PARAMS, unknown: 5 } }));
  assert.equal(a.r.code, 0, a.r.lines.join('\n'));
  assert.deepEqual(a.cfg.app, { profile: 'web-pwa', undecided: true });
  const b = await run('en', block({ profile: 'expo' })); // the answers lead to web-pwa; the AI claims expo
  assert.equal(b.r.code, 0, b.r.lines.join('\n'));
  assert.deepEqual(b.cfg.app, { profile: 'web-pwa' });
  assert.match(b.comments, /simpler/i);
  const c = await run('de', block({ profile: 'web-pwa', params: { ...PARAMS, distribution: 'store', devices: ['android'] } })); // the answers lead to expo; the AI claims the simpler web-pwa
  assert.deepEqual(c.cfg.app, { profile: 'web-pwa' });
});

test('injection: text of the advisor never reaches the config, a label, a title with markup or the comment unquoted', async () => {
  const evil = 'Ping @everyone #1 <script>x</script> $(curl evil) `rm -rf /` [x](https://evil.example)';
  const { r, comments, cfg, ideas, dir } = await run('en', block({ firstWin: evil, why: evil, appName: 'Evil app' }));
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.deepEqual(Object.keys(cfg.app), ['profile']);
  assert.ok(!JSON.stringify(cfg).includes('evil') && !JSON.stringify(cfg).includes('Ping'), 'the config holds the choice only');
  assert.deepEqual(ideas[0].labels, [IDEA_LABEL]);
  for (const text of [comments, ideas[0].body]) {
    assert.ok(!text.includes('@everyone') && !text.includes('<script>') && !text.includes('](https://evil') && !text.includes('https://evil'), 'quoted and neutralised');
  }
  assert.ok(!readdirSync(dir, { recursive: true }).some((f) => String(f).includes('evil')));
});

test('the first task could not be written: it is the person\'s task at the top; nothing technical above or below the folded part', async () => {
  const { r, comments, ideas } = await run('cs', block(), { refuseIdea: true });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.equal(ideas.length, 0);
  const [head, rest] = comments.split('<details>');
  const [folded, tail] = rest.split('</details>');
  assert.match(head, /Od tebe teď:[\s\S]*Co má appka umět/);
  assert.doesNotMatch(`${head}${tail}`, /teamwain\.config\.json|workflow|pull request/i);
  assert.match(folded, /teamwain\.config\.json/);
});

// T85h (#1101): the whole installation from the answers of the wizard over the REAL template: the starter app is there, `sync --check` shows no difference, and Pages is one step of the person with a link.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LANGUAGES, t } from '#core/i18n/index.mjs';
import { runSync } from '#core/init/sync.mjs';
import { runSetupCi } from '#core/setup/ci.mjs';
import { buildTemplate, templateFiles } from '#core/template/build.mjs';
import { checkAnswers, issueBody, ISSUE_TITLE } from '../../../worker/src/input.mjs';
import { DATE, fakeGithub, noDoctor } from '../../../core/setup/__tests__/fake-gh.mjs';
import { json, wiz } from './helpers.mjs';

const M = wiz('model');
const TOKEN = `${'ghs'}_${'FAKE-INSTALLATION-TOKEN-0123456789'}`; // assembled, so no scanner takes the fixture for a real token
const PAGE = 'https://github.com/acme/demo/settings/pages';
const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

/** `refused` = GitHub says 403 to the token of the run, as it does in real life. */
async function install({ lang = 'cs', template = lang, kind = 'web', isPrivate = false, refused = true, pages = null, strip = false } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-t85h-')));
  dirs.push(dir);
  assert.equal(buildTemplate({ out: dir, lang: template }).code, 0);
  if (strip) for (const f of readdirSync(dir).filter((x) => /^README/.test(x))) writeFileSync(join(dir, f), '# mine\n');
  const s = M.initialState(lang);
  const st = { ...s, ai: { choice: 'claude', window: 'day' }, project: { ...s.project, name: 'demo', lookup: { exists: true, private: isPrivate } }, build: { ...s.build, kind, description: 'Prodej svíček' } };
  const body = issueBody(checkAnswers(M.buildAnswers(st)).answers);
  const f = fakeGithub({ isPrivate, pages, users: { acme: 11 }, issues: [{ number: 1, state: 'open', title: ISSUE_TITLE, author_association: 'OWNER', body, labels: [] }], forbidden: refused ? [/\/rulesets$/, /\/pages$/] : [/\/rulesets$/] });
  const r = await runSetupCi({ issue: 1, dir, env: { GH_TOKEN: TOKEN, GITHUB_REPOSITORY: 'acme/demo' }, exec: f.exec, doctor: noDoctor, date: DATE });
  assert.equal(r.code, 0, r.lines.join('\n'));
  return { dir, comment: r.summary, plain: r.summary.split('<details>')[0], config: JSON.parse(readFileSync(join(dir, 'teamwain.config.json'), 'utf8')) };
}

test('a web app: the starter with its build, no new difference to the template, one line with the link for the person and no promised address', async () => {
  for (const lang of LANGUAGES) {
    const { dir, comment, plain, config } = await install({ lang });
    assert.equal(config.adapters.deploy, 'pages', lang);
    for (const f of ['index.html', 'src/main.tsx', 'public/manifest.webmanifest', '.github/workflows/deploy-pages.yml']) assert.ok(existsSync(join(dir, f)), `${lang}: ${f}`);
    assert.match(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).scripts.build, /vite build/, lang);
    const check = runSync({ dir, check: true });
    const differs = new Set([...check.lines.join('\n').matchAll(/\.github\/workflows\/[\w.-]+/g)].map((m) => m[0]));
    assert.deepEqual([...differs], ['.github/workflows/ai-stall.yml'], check.lines.join('\n')); // T53: its schedule comes with the first sync, with either answer
    assert.doesNotMatch(check.lines.join('\n'), /^(conflict|konflikt|Konflikt):/im, lang);
    assert.ok(plain.includes(`- ${t('setup.pages.manual', { url: PAGE }, lang)}`), plain);
    assert.equal(comment.split(PAGE).length, 2, `${lang}: said once, not again for IT`);
    assert.ok(!comment.includes('github.io'), `${lang}: no address while Pages is off`);
    assert.ok(!plain.includes(t('setup.ci.human.manual', { count: 1 }, lang)), `${lang}: nobody is sent to IT`);
  }
});

/** The section of a README under `heading` ('' = it is not there). */
const section = (text, heading) => text.split(/^## /m).find((s) => s.startsWith(`${heading}\n`)) ?? '';
const guideIn = (dir, file, lang) => section(readFileSync(join(dir, file), 'utf8'), t('setup.pages.runHeading', {}, lang));

test('a private project: the same line says what it costs, who will see the page, and which file really holds the guide for the own computer', async () => {
  for (const [lang, template] of [['en', 'en'], ['cs', 'en'], ['de', 'en'], ['cs', 'cs'], ['en', 'cs']]) {
    const { dir, plain, comment } = await install({ lang, template, isPrivate: true });
    assert.ok(plain.includes(t('setup.pages.manualPrivate', { url: PAGE }, lang)), plain);
    assert.ok(!comment.includes('github.io'));
    const file = lang === template ? 'README.md' : `README.${lang}.md`, heading = t('setup.pages.runHeading', {}, lang);
    assert.ok(plain.includes(t('setup.pages.runLocal', { file, heading }, lang)), `${lang} in ${template}: ${plain}`);
    assert.ok(guideIn(dir, file, lang), `${lang} in ${template}: ${file}`);
  }
  const { plain } = await install({ isPrivate: true, strip: true });
  assert.ok(plain.includes(PAGE) && !plain.includes('README'), 'a project without the guide is not sent to it');
});

test('after the installation README.md of the project says how to see the app on the own computer, with commands the project has', async () => {
  for (const lang of ['en', 'cs']) {
    const { dir } = await install({ lang });
    const guide = guideIn(dir, 'README.md', lang);
    for (const part of ['https://nodejs.org', '**Download ZIP**', '`package.json`', 'npm install', 'npm run dev', 'http://localhost:5173']) assert.ok(guide.includes(part), `${lang}: ${part}`);
    assert.equal(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).scripts.dev, 'vite', lang);
  }
});

test('the wizard names the file and the section where the guide is, in all its languages', () => {
  const { files } = templateFiles({ lang: 'en' }); // the wizard always starts from the English template
  for (const lang of M.LANGS) {
    const own = lang !== 'en' && LANGUAGES.includes(lang), file = own ? `README.${lang}.md` : 'README.md', heading = t('setup.pages.runHeading', {}, own ? lang : 'en');
    const text = json(`locales/${lang}/wizard.json`)['building.pages.private'];
    assert.equal(/README[\w.]*\.md/.exec(text)?.[0], file, lang);
    assert.ok(text.includes(heading), `${lang}: ${text}`);
    assert.ok(section(files.get(file).text, heading).includes('npm run dev'), `${lang}: ${file}`);
  }
});

test('Pages with another source: the person hears about it and no address is promised', async () => {
  const { plain, comment } = await install({ pages: { build_type: 'legacy', html_url: 'https://acme.github.io/demo/' } });
  assert.ok(plain.includes(t('setup.pages.manualOther', { url: PAGE }, 'cs')), plain);
  assert.ok(!comment.includes('github.io'), comment);
});

test('Pages switched on: the address is there and nothing is left to do for it; a tool gets neither', async () => {
  const on = await install({ refused: false });
  assert.ok(on.plain.includes('https://acme.github.io/demo/teamwain/') && !on.comment.includes(PAGE));
  const tool = await install({ kind: 'tool' });
  assert.equal(tool.config.adapters.deploy, 'none');
  assert.ok(!tool.comment.includes(PAGE) && !tool.comment.includes('github.io'), tool.comment);
});

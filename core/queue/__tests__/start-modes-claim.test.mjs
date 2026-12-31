// T214 (#1435): the two modes without a key (`person-start` = a person sends a message to ChatGPT, `github-automation` = Copilot) build what a person agreed to, and nothing else. There is no Dispatcher and no reviewer of tasks there,
// so before T214 `claim` waited for a review nobody writes; only a step of a confirmed plan (`plan.first`) or a task released by the own hand of a person could start. The project comes from `init` and the command runs as the role runs it (claim-project.mjs).
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AI_MODES_ALL, AI_QUEUE_MODES, takesOwnWork } from '#core/dispatch/ai-mode.mjs';
import { fingerprintLine, RISK_GUARD_MARK, taskFingerprint, APPROVE_MARK } from '#core/dispatch/approve-reply.mjs';
import { TEAMWAIN_APP_ID } from '#core/connections/wizard-app.mjs';
import { hourlyConfig, isHourly } from '../issue-gate.mjs';
import { bodySha256 } from '../night-claim.mjs';
import { cmdClaim } from '../night-queue.mjs';
import { BY_AI, LABELED_AT, YES, body, claim, person, planned, project, said, step, useContextOf, viaAi } from './claim-project.mjs';

const MODES = [['person-start', { aiMode: 'person-start', sessions: 'codex' }], ['github-automation', { aiMode: 'github-automation', sessions: 'copilot', isPrivate: true }]];
const BY_HAND = { ...BY_AI, performed_via_github_app: null }, STRANGER = { user: { login: 'mallory', type: 'User' }, author_association: 'NONE' };
const after = (seconds) => new Date(Date.parse(LABELED_AT) + seconds * 1000).toISOString(), lone = (over = {}, label) => step(5, { body: body({ idea: null }), ...over }, label);
const review = (verdict, text) => said(4, `## TASK REVIEW\nVerdict: **${verdict}**\nbody-sha256: ${bodySha256(text)}\nLast included comment: 0`);
const refused = (r, why) => { assert.equal(r.code, 2, r.out); assert.match(r.out, why); };
/** Words of a factory with more roles and names of its files; the person who starts the AI knows neither. */
const INTERNAL = /revi[sz]|review|brána|\.json|\.mjs|trust\./i;

test('one list says where the AI takes the work itself; no `ai` and the Dispatcher are not in it', () => {
  assert.deepEqual([...AI_QUEUE_MODES], ['chat-task', 'person-start', 'github-automation']);
  assert.deepEqual(AI_MODES_ALL.filter((mode) => !takesOwnWork({ ai: { mode } })), ['routines-api']);
  for (const config of [null, {}, { ai: {} }, { ai: { mode: 'routines-api' } }, { ai: { mode: ['chat-task'] } }]) assert.equal(isHourly(config), false);
});

for (const [mode, options] of MODES) {
  describe(`claim in ${mode} (T214)`, () => {
    const p = project(undefined, options);
    useContextOf(p);
    test('a step of the plan a person confirmed starts, with the name of any model or none, also asked for by its number', () => {
      assert.equal(JSON.parse(readFileSync(join(p.dir, 'teamwain.config.json'), 'utf8')).ai.mode, mode);
      for (const model of ['gpt-6-codex', 'something new', '', null, 'sonnet']) assert.deepEqual(claim(p, [step(5)], { model }), { code: 0, out: '5' }, String(model));
      assert.deepEqual(claim(p, [step(5)], { model: 'gpt-6-codex', n: ['5'] }), { code: 0, out: '5' });
    });
    test('without the consent of a person it does not start: no answer, the "yes" of an AI, a draft, a task outside every plan', () => {
      for (const answers of [[], [said(2, 'Yes, build it', viaAi), YES[1]]]) refused(claim(p, [step(5)], { ideas: planned(p, answers) }), /your answer is missing\. Open the idea #4 /);
      for (const over of [{}, { body: body({ idea: null }) }]) refused(claim(p, [step(5, over, 'prompt:draft')]), /still a draft\..* first remove the label "prompt:draft" and then add "prompt:ready"/);
      for (const [task, more] of [[step(5, { body: body({ idea: null }) })], [step(5, { body: body({ idea: null }) }), { n: ['5'] }]]) refused(claim(p, [task], more), /your consent is missing/);
    });
    test('a task of a stranger does not start and gets no advice how to let it in', () => {
      for (const label of ['prompt:ready', 'prompt:draft']) for (const who of [STRANGER, { ...person, author_association: 'NONE' }]) {
        const r = claim(p, [step(5, { ...who, performed_via_github_app: null }, label)], { events: [BY_HAND] });
        refused(r, who === STRANGER ? /mallory/ : /NONE/); assert.doesNotMatch(r.out, /your (?:consent|answer) is missing|still a draft/);
      }
    });
    test('a text changed after the consent does not start: the plan in the task, or the task the person said yes to', () => {
      refused(claim(p, [step(5, { body: body().replace('Write down days off.', 'Write down everything.') })]), /does not match the confirmed plan/);
      const lone = step(5, { body: body({ idea: null }) }), ask = said(1, `${RISK_GUARD_MARK}\n${fingerprintLine(taskFingerprint(lone))}\nStart?`), comments = [ask, said(2, 'yes'), said(3, APPROVE_MARK)];
      assert.equal(claim(p, [lone], { comments }).out, '5');
      refused(claim(p, [{ ...lone, body: lone.body.replace('Names and days off.', 'Names and salaries.') }], { comments }), /your consent is missing/);
    });
    test('a task the owner wrote is no consent yet: the ready label of a bot, of an app or of a stranger starts nothing', () => {
      const own = lone({ performed_via_github_app: null });
      for (const over of [{ actor: { login: 'copilot[bot]', type: 'Bot' }, performed_via_github_app: null }, { actor: { login: 'github-actions[bot]', type: 'Bot' }, performed_via_github_app: null }, viaAi, { performed_via_github_app: { id: 2, slug: 'chatgpt-codex-connector' } }, { ...BY_HAND, actor: { login: 'mallory', type: 'User' } }]) {
        for (const n of [[], ['5']]) refused(claim(p, [own], { events: [{ ...BY_AI, ...over }], n }), /your consent is missing/);
      }
      refused(claim(p, [own], { events: [] }), /your consent is missing/);
      assert.equal(claim(p, [own], { events: [BY_HAND] }).out, '5');
    });
    test('a text changed after the label by the own hand does not start, also when a later comment or label hides the change', () => {
      const changed = (seconds) => lone({ body: body({ idea: null }).replace('Names and days off.', 'Names and salaries.'), updated_at: after(seconds) }), other = { ...BY_AI, label: { name: 'extra' }, created_at: after(120) };
      for (const n of [[], ['5']]) refused(claim(p, [changed(60)], { events: [BY_HAND], n }), /the task changed after your consent.*remove the label "prompt:ready"/);
      refused(claim(p, [changed(120)], { events: [BY_HAND, other] }), /the task changed after your consent/);
      refused(claim(p, [changed(120)], { events: [BY_HAND], comments: [said(9, 'done', { ...viaAi, created_at: after(120), updated_at: after(120) })] }), /the task changed after your consent/);
      const wizard = { performed_via_github_app: { id: TEAMWAIN_APP_ID } };
      refused(claim(p, [changed(60)], { events: [{ ...BY_HAND, ...wizard }] }), /the task changed after your consent/); // the button of the wizard is the hand of the person too
      assert.equal(claim(p, [lone()], { events: [{ ...BY_HAND, ...wizard }] }).out, '5');
      refused(claim(p, [changed(60)], { events: [BY_AI] }), /your consent is missing/);
      refused(claim(p, [lone({ updated_at: undefined })], { events: [BY_HAND] }), /the task changed after your consent/);
      refused(claim(p, [step(5, { body: body().replace('Write down days off.', 'Write down everything.'), updated_at: after(60) })], { events: [BY_HAND] }), /the task changed after your consent/);
      assert.equal(claim(p, [changed(180)], { events: [BY_HAND, { ...BY_HAND, event: 'unlabeled', created_at: after(170) }, { ...BY_HAND, created_at: after(180) }] }).out, '5', 'the label put on again');
      assert.equal(claim(p, [lone({ updated_at: after(1) })], { events: [BY_HAND] }).out, '5', 'GitHub writes the two times one after the other');
    });
    test('no advice where a consent opens nothing: a task that is running, in review, merged or closed', () => {
      for (const n of [[], ['5']]) {
        for (const label of ['prompt:running', 'prompt:review', 'prompt:merged']) {
          for (const labels of [['prompt', label], ...(label === 'prompt:running' ? [['prompt', 'prompt:ready', label]] : [])]) {
            const r = claim(p, [lone({ labels: labels.map((name) => ({ name })) })], { events: [BY_HAND], n });
            refused(r, new RegExp(`má štítek ${label}`)); assert.doesNotMatch(r.out, /consent|"yes"|REVI/);
          }
        }
        const r = claim(p, [lone({ state: 'closed' })], { events: [BY_HAND], n });
        refused(r, /není otevřené \(closed\)/); assert.doesNotMatch(r.out, /consent|"yes"|REVI/);
      }
    });
    test('a review that speaks against the task stays in the refusal, the label alone would not help', () => {
      for (const [label, events] of [['prompt:ready', [BY_HAND]], ['prompt:ready', [BY_AI]], ['prompt:draft', []]]) {
        for (const [comment, why] of [[review('NOT OK', body({ idea: null })), /nemá verdikt OK/], [review('OK', 'another text'), /text issue se změnil po revizi/]]) {
          const r = claim(p, [lone({ comments: [comment] }, label)], { events, comments: [comment] });
          refused(r, why); assert.doesNotMatch(r.out, /your consent is missing/);
        }
      }
    });
    test('a consent does not switch the machine off: a missing section, a file that is not there, a control file', () => {
      for (const [change, why] of [[(b) => b.replace('## REPORT', '## Other'), /REPORT/], [(b) => b.replace('src/app.ts', 'src/missing.ts'), /missing\.ts/], [(b) => b.replace('src/app.ts', 'teamwain.config.json'), /řídicí soubory[^;\n]*teamwain\.config\.json/]]) {
        for (const events of [[BY_AI], [BY_HAND]]) refused(claim(p, [step(5, { body: change(body()) })], { events }), why);
      }
    });
    test('paths only for the top tier stay closed to a model nobody knows', () => {
      const task = step(5, { body: body({ touches: '+.github/workflows/new.yml' }) });
      for (const [model, n] of [['gpt-6-codex', []], ['gpt-6-codex', ['5']], ['', ['5']], [null, []]]) refused(claim(p, [task], { model, n, events: [BY_HAND] }), /opusOnlyTouches[^;\n]*\.github\/workflows\/new\.yml/);
    });
    test('the advice works: the ready label by the own hand starts the task', () => {
      const lone = step(5, { body: body({ idea: null }) });
      refused(claim(p, [lone]), /add the label "prompt:ready"/);
      assert.equal(claim(p, [lone], { events: [BY_HAND] }).out, '5');
      assert.equal(claim(p, [step(5, { body: body().replace('Write down days off.', 'Write down everything.') })], { events: [BY_HAND] }).out, '5');
    });
    test('a project that set `reviewByValidator` itself keeps its own setting, `enabled: false` too', () => {
      const wq = { labels: { state: { pripraveno: 'r' } }, limits: { day: {} } }, config = { ai: { mode }, trust: { actors: ['a'] } };
      assert.deepEqual(hourlyConfig(wq, config).limits.day.reviewByValidator, { enabled: true, label: 'r', labelActor: 'a' });
      const own = { ...wq, limits: { day: { reviewByValidator: { enabled: false } } } };
      assert.equal(hourlyConfig(own, config), own);
      const off = project((cfg, dir) => { const f = join(dir, cfg.files?.workQueue ?? 'deploy/work-queue.json'), q = JSON.parse(readFileSync(f, 'utf8')); q.limits.day.reviewByValidator = { enabled: false, label: q.labels.state.pripraveno, labelActor: 'acme', toleranceSec: 0 }; writeFileSync(f, JSON.stringify(q)); }, options);
      refused(claim(off, [step(5, { body: body({ idea: null, risk: 'A' }) })]), /TASK REVIEW/);
      assert.equal(claim(p, [step(5, { body: body({ idea: null, risk: 'A' }) })]).out, '5');
    });
    for (const [language, consent, answer, draft] of [['cs', /chybí váš souhlas\. .*přidejte mu/, /chybí vaše odpověď\. Otevřete nápad #4 /, /nejdřív odeberte štítek „prompt:navrh“ a potom mu vlastní rukou přidejte „prompt:pripraveno“/], ['en', /your consent is missing\. .*add the label/, /your answer is missing\. Open the idea #4 /, /first remove the label "prompt:draft" and then add "prompt:ready"/], ['de', /Ihre Zustimmung fehlt\. .*geben Sie ihr/, /Ihre Antwort fehlt\. Öffnen Sie die Idee #4 /, /zuerst das Label „prompt:[a-z]+“ und fügen Sie dann selbst „prompt:[a-z]+“ hinzu/]]) {
      test(`the refusal says what to do, in plain words (${language})`, () => {
        const q = project(undefined, { ...options, language }), { pripraveno, navrh } = JSON.parse(readFileSync(join(q.dir, 'deploy/work-queue.json'), 'utf8')).labels.state, events = [{ ...BY_AI, label: { name: pripraveno } }];
        const outs = [[step(5, {}, navrh), draft], [step(5, { body: body({ idea: null }) }, pripraveno), consent], [step(5, {}, pripraveno), answer, planned(p, [])]].map(([task, why, ideas = planned(p, YES)]) => { const r = claim(q, [task], { ideas, events }); refused(r, why); return r.out; });
        for (const out of outs) assert.doesNotMatch(out, INTERNAL);
      });
    }
  });
}

test('the same over the API of GitHub, without downloaded files', async (ctx) => {
  const p = project(undefined, MODES[0][1]);
  useContextOf(p);
  const rootBefore = process.env.TEAMWAIN_PROJECT_ROOT;
  ctx.after(() => { if (rootBefore === undefined) delete process.env.TEAMWAIN_PROJECT_ROOT; else process.env.TEAMWAIN_PROJECT_ROOT = rootBefore; });
  process.env.TEAMWAIN_PROJECT_ROOT = p.settings;
  const cfg = JSON.parse(readFileSync(join(p.dir, 'deploy/work-queue.json'), 'utf8')), config = JSON.parse(readFileSync(join(p.dir, 'teamwain.config.json'), 'utf8'));
  const run = async (answers) => {
    const { issue, comments } = planned(p, answers)[4], out = [];
    const client = {
      repo: 'acme/demo',
      call: async (_, path) => { if (path === '/issues/4') return issue; if (path.startsWith('/contents/')) return { content: Buffer.from('/core/connections/bin/connections.mjs').toString('base64') }; if (path === '/repos/acme/demo') return { full_name: 'acme/demo' }; throw Object.assign(new Error(path), { status: 404 }); },
      paginate: async (path) => (path.startsWith('/issues?') ? [step(5)] : path === '/issues/4/comments' ? comments : path === '/issues/5/events' ? [BY_AI] : []),
    };
    const loadInputs = async () => ({ repoFiles: ['src/app.ts'] });
    return { code: await cmdClaim({ client, cfg, project: config, root: p.settings, actors: [person.user.login], lang: 'en', loadInputs, write: (l) => out.push(l), args: { day: true, night: false, issuesJson: null, apply: false, positional: [''], repoRoot: p.dir, now: null } }), out: out.join('\n') };
  };
  assert.deepEqual(await run(YES), { code: 0, out: '5' });
  refused(await run([]), /your answer is missing\. Open the idea #4 /);
});

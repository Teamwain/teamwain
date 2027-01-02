// The made-up project with a finished step that waits for the person (T156, #1353), for change-browser.test.mjs and mine-browser.test.mjs.
import { APPROVES_MARK } from '#core/approval/overview-app.mjs';
import { renderQuestion } from '#core/connections/format.mjs';
import { NAME } from './three-steps-harness.mjs';

export const WEB = `https://github.com/jana/${NAME}`, SHA = 'a'.repeat(40);
const READY = { ai: 'done', install: 'done', issue: true, made: true, installed: true, project: NAME, signedIn: true };
const me = { author_association: 'OWNER', user: { login: 'jana', type: 'User' } };
export const bot = { author_association: 'NONE', user: { login: 'github-actions[bot]', type: 'Bot' } };
const said = (id, body, more = {}) => ({ ...me, id, body, performed_via_github_app: null, created_at: `2026-12-28T07:0${id}:00Z`, updated_at: `2026-12-28T07:0${id}:00Z`, issue_url: `https://api.github.com/repos/jana/${NAME}/issues/5`, ...more });
const PLAN = renderQuestion({ plan: { does: ['Zakázky.'], who: 'Šest lidí.', data: 'Jména.', undo: 'Týden.', check: 'Zkouška.', flows: 'Nic nečte odjinud a nic neposílá.', steps: ['Seznam'], not: ['Platby'] }, links: [], questions: [] }, { files: 0, lang: 'cs' });
const BAD = process.env.SHOTS ? '' : ' <img src=x onerror="window.hacked=1">'; // markup in the text of the project; not in the pictures for people
const task = (number, title, label) => ({ ...me, number, title, body: 'x\n<!-- teamwain-idea-source: #5 -->', state: 'open', labels: [{ name: 'prompt' }, { name: label }], html_url: `${WEB}/issues/${number}`, updated_at: new Date().toISOString() });
export const world = (over = {}) => ({ ...READY, said: [said(1, PLAN), said(2, 'Ano, postavit'), said(3, '<!-- teamwain-idea v1 done -->\n- #6')], steps: [task(6, 'Hledání podle zákazníka', 'prompt:review'), task(7, 'Přehled pro vedoucího', 'prompt:pripraveno')], change: {
  head: SHA, start: [{ ...bot, id: 1, body: `## Hotovo\n\n${APPROVES_MARK}` }], issue: { ...me, number: 20, title: 'x', state: 'open', pull_request: {}, body: 'Refs #6', labels: [], html_url: `${WEB}/pull/20` },
  comments: [said(4, `## REPORT pro Chat\n\n### Pro tebe\nV seznamu zakázek je nahoře políčko. Napíšete do něj zákazníka${BAD} a zůstanou jen jeho zakázky.\n\n### Testy`), said(5, `## RECENZE — schváleno (riziko A)\n<!-- recenzent:${SHA} -->`), { ...bot, id: 6, body: `<!-- teamwain-pr-preview -->\nNáhled: https://jana.github.io/${NAME}/preview/pr-20/ — otevři` }] }, ...over });

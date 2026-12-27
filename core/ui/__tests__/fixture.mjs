// Shared sample of status.json for the dashboard tests (T10e, #259): one valid document, built by hand (no GitHub, no clock).
import { LANGUAGES } from '#core/i18n/index.mjs';

const both = (en, cs, extra = {}) => ({ en: { ...en, ...extra.en }, cs: { ...cs, ...extra.cs }, de: { ...en, ...extra.en } }); // T13d: the sample's German texts are the English ones (the test only needs a complete text per language)

export const sampleStatus = () => ({
  v: 1,
  generatedAt: '2026-12-13T17:30:00.000Z',
  source: 'workflow',
  language: 'cs',
  progress: { done: 1, total: 3 },
  items: [
    { id: 'step-labels', who: 'auto', state: 'done', optional: false, minutes: 1, url: null, text: both({ what: 'Create the labels', why: 'The queue needs them.' }, { what: 'Založit štítky', why: 'Fronta je potřebuje.' }) },
    { id: 'routines', who: 'user', state: 'todo', optional: false, minutes: 15, url: 'https://github.com/acme/demo/settings/secrets/actions', text: both({ what: 'Paste one token', why: 'Only you may store it.' }, { what: 'Vlož jeden token', why: 'Uložit ho smíš jen ty.' }) },
    { id: 'first-run', who: 'ai', state: 'unknown', optional: false, minutes: 0, url: 'https://github.com/acme/demo/issues', text: both({ what: 'First task', why: 'Proves it works.' }, { what: 'První zadání', why: 'Ověří, že to funguje.' }) },
    { id: 'step-ruleset', who: 'user', state: 'todo', optional: true, minutes: 2, url: 'https://github.com/acme/demo/settings/rules', text: both({ what: 'Protect the main branch', why: 'Safer.', risk: 'Without it anyone with write access can push to main.' }, { what: 'Chránit hlavní větev', why: 'Bezpečnější.', risk: 'Bez toho může do main pushnout každý s právem zápisu.' }) },
  ],
  activity: [
    { kind: 'issue', number: 12, url: 'https://github.com/acme/demo/issues/12', status: 'running', text: both({ text: 'The AI is working on it.' }, { text: 'AI na tom pracuje.' }) },
    { kind: 'pr', number: 13, url: 'https://github.com/acme/demo/pull/13', status: 'review', text: both({ text: 'Waiting for your approval – tap here.' }, { text: 'Čeká na tvoje schválení – klepni sem.' }) },
  ],
  app: { url: 'https://acme.github.io/demo/' },
  secrets: { name: 'TEAMWAIN_DISPATCH_ENV', url: 'https://github.com/acme/demo/settings/secrets/actions', roles: [{ role: 'implementator', idName: 'ROUTINE_IMPLEMENTATOR_ID', tokenName: 'ROUTINE_IMPLEMENTATOR_TOKEN' }, { role: 'recenzent', idName: 'ROUTINE_RECENZENT_ID', tokenName: 'ROUTINE_RECENZENT_TOKEN' }] },
  help: { url: 'https://github.com/acme/demo/issues/new?template=help.yml' },
  costs: { github: 'https://github.com/pricing', claude: 'https://claude.com/pricing' },
  undo: { url: 'https://github.com/acme/demo/actions/workflows/undo.yml' },
});

/** T28e (#471): the part `pulpit` of the sample (one change in review, the advisor, the control issue); the tests add it to `sampleStatus()` where they need it. */
export const samplePulpit = () => ({
  project: { name: 'demo', doneUrl: 'https://github.com/acme/demo/pulls?q=is%3Apr+is%3Amerged' },
  approvals: [{ number: 13, url: 'https://github.com/acme/demo/pull/13', checks: { tests: 'ok', review: 'unknown' }, changes: both({ text: 'This change touches 3 files.' }, { text: 'Tahle změna se týká 3 souborů.' }) }],
  idea: { url: 'https://github.com/acme/demo/issues/new?template=new-idea.yml' },
  ask: { url: 'https://github.com/teamwain/teamwain/blob/v1.0.0/templates/advisor/prompt.en.md', summary: both({ text: 'Project demo (web-pwa).' }, { text: 'Projekt demo (web-pwa).' }) },
  settings: { people: { url: 'https://github.com/acme/demo/settings/access' }, codex: { url: 'https://chatgpt.com/codex' }, pause: { url: 'https://github.com/acme/demo/issues/7' } },
});

// the texts of the sample must cover every language of the product
export const SAMPLE_OK = LANGUAGES.every((l) => sampleStatus().items.every((i) => i.text[l]));

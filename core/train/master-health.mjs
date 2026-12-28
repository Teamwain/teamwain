// Ported from <upstream> scripts/release/lib/master-health.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — default-branch health watcher: gate verdict, messages and the "master-red" issue. Port: only wording (no PM channel name; the doc path comes from the context).
// Čisté funkce + tenká vrstva nad vloženým klientem GitHubu a vloženým notify. Volá je cli/master-health-report.mjs (job „Hlášení“ workflow master-health).
//
// Pravidla (zadání běhu L):
//   červená               → oznámení + issue se štítkem master-red (otevřené issue se doplní komentářem, nové se nezakládá)
//   zelená + otevřené issue → komentář s odkazem na zelený běh, issue se zavře, krátký oznámení „master zase zelený“
//   zelená bez issue        → nic (žádný spam)
//   zrušeno / přeskočeno    → nic (concurrency zrušila starší běh, nebo brána neběžela; verdikt dá novější běh)
// Chyba API (issue) NIKDY nesmí spolknout oznámení o červeném masteru: nejdřív se zkusí issue, pak se vždy pošle zpráva
// (s poznámkou, že issue se nepodařilo založit). Skript kvůli chybě API nepadá — červená brána je vidět i tak.

import { isLoginOrBot } from '#core/github/login.mjs';
import { DEFAULT_LANGUAGE, t } from '#core/i18n/index.mjs';

// T28a (#465): every text a PERSON reads (notification, issue, comments) is in `locales/<lang>/train.json` (language of the project), and says "default branch", not "master" (a new project has `main`).
// The label `master-red` stays (a finished project finds its open issue by it, whatever the title says).
export const RED_LABEL = 'master-red';
/** T94j: in a taken-over project (`ctx.ownOnly`) the older automation may keep an issue with the same label; only an issue with this marker is ours to comment and close. */
const OWN_MARKER = '<!-- teamwain-master-red v1 -->';
const tr = (ctx, key, vars) => t(`train.masterHealth.${key}`, vars, ctx?.lang ?? DEFAULT_LANGUAGE);
/** Title of the issue in a language (the old Czech title "master je červený" is only in the history of existing projects; they are found by the label). */
export const redTitle = (lang = DEFAULT_LANGUAGE) => t('train.masterHealth.redTitle', {}, lang);

/** Výsledek jobu brány (needs.gate.result) → červená / zelená / nic. Neznámá hodnota = nic (nehlásit zbytečně). */
export function verdictOf(result) {
  if (result === 'failure') return 'red';
  if (result === 'success') return 'green';
  return 'ignore';
}

/** Login GitHubu: jen znaky, které login smí mít (jinak prázdné). Nic jiného o autorovi se neposílá. */
export const sanitizeLogin = (s) => (isLoginOrBot(String(s ?? '').trim()) ? String(s).trim() : '');

/** První řádek titulku commitu bez zpětných apostrofů a řídicích znaků, nejvýš 100 znaků. */
export const sanitizeSubject = (s) => String(s ?? '').split(/\r?\n/)[0].replace(/[`\u0000-\u001f]/g, '').trim().slice(0, 100);

/** Kontext běhu z prostředí GitHub Actions (nic z toho není tajné). */
export function contextFromEnv(env = process.env) {
  const sha = /^[0-9a-f]{7,40}$/i.test(env.GITHUB_SHA ?? '') ? env.GITHUB_SHA : '';
  const server = env.GITHUB_SERVER_URL || 'https://github.com';
  const repo = env.GITHUB_REPOSITORY ?? '';
  return {
    lang: env.TRAIN_LANGUAGE || DEFAULT_LANGUAGE, // the CLI sets it from the project config (`project.language`); outside of it: the default language
    result: env.GATE_RESULT ?? '',
    full: env.FULL_OUTCOME ?? '',
    kind: env.GATE_KIND ?? '',
    sha,
    short: sha.slice(0, 7),
    docs: env.TRAIN_DOCS || undefined,
    login: sanitizeLogin(env.COMMIT_AUTHOR),
    subject: sanitizeSubject(env.COMMIT_SUBJECT),
    runUrl: env.GITHUB_RUN_ID && repo ? `${server}/${repo}/actions/runs/${env.GITHUB_RUN_ID}` : '',
    commitUrl: sha && repo ? `${server}/${repo}/commit/${sha}` : '',
  };
}

/** Co přesně spadlo: samotné check:full (kód), nebo brána před ním (runner, instalace, checkout). */
export function failureNote(ctx) {
  if (ctx.full === 'failure') return tr(ctx, 'failFull', { docs: ctx.kind === 'docs' ? ' --docs-only' : '' });
  if (ctx.full === 'cancelled') return tr(ctx, 'failCancelled');
  return tr(ctx, 'failBefore');
}

const commitLine = (ctx) => `${ctx.short || '?'}${ctx.subject ? ` — ${ctx.subject}` : ''}`;

/**
 * Zpráva do oznámení o červeném masteru (TG-1): verdikt + jedna akce + odkaz na běh. Commit, co spadlo, odkaz na commit a stav issue
 * jsou v issue `master-red` a v souhrnu běhu (`redDetail`) — do oznámení nepatří. issue = { number, created } | null.
 */
export function redMessage(ctx, issue, apiError = null) {
  const out = [tr(ctx, 'redMessage', { sha: ctx.short || '?' })];
  if (!issue) out.push(tr(ctx, 'issueFailed'));
  if (ctx.runUrl) out.push(ctx.runUrl);
  return out.join('\n');
}

/** Podrobnosti červeného masteru jen do souhrnu běhu (commit, příčina, issue, chyba API). */
export function redDetail(ctx, issue, apiError = null) {
  const out = [tr(ctx, 'commitLine', { line: commitLine(ctx) })];
  if (ctx.commitUrl) out.push(ctx.commitUrl);
  out.push(failureNote(ctx));
  if (issue) out.push(tr(ctx, 'issueState', { n: issue.number, state: tr(ctx, issue.created ? 'stateNew' : 'stateUpdated'), label: RED_LABEL }));
  else out.push(tr(ctx, 'issueNotWritten', { label: RED_LABEL, err: apiError ? ` (${String(apiError).split('\n')[0].slice(0, 120)})` : '' }));
  return out.join('\n');
}

/** Zpráva do oznámení: master je zase zelený (tichá ✅, issue zavřeno). */
export function greenMessage(ctx, issueNumber) {
  const out = [tr(ctx, 'greenMessage', { n: issueNumber })];
  if (ctx.runUrl) out.push(ctx.runUrl);
  return out.join('\n');
}

const details = (ctx) => [
  `- ${tr(ctx, 'dCommit')}: ${ctx.commitUrl ? `[\`${ctx.short}\`](${ctx.commitUrl})` : `\`${ctx.short || '?'}\``}${ctx.subject ? ` — \`${ctx.subject}\`` : ''}`,
  ...(ctx.login ? [`- ${tr(ctx, 'dAuthor')}: ${ctx.login}`] : []),
  `- ${tr(ctx, 'dFailed')}: ${failureNote(ctx)}`,
  `- ${tr(ctx, 'dRun')}: ${ctx.runUrl || tr(ctx, 'noUrl')}`,
];

/** Obsah nového issue. */
export function issuePayload(ctx) {
  const body = [
    tr(ctx, 'body'),
    '',
    ...details(ctx),
    '',
    tr(ctx, 'procedure', { docs: ctx.docs ?? 'docs/release-train.md' }),
    tr(ctx, 'step1'),
    tr(ctx, 'step2'),
    tr(ctx, 'step3'),
  ].join('\n');
  return { title: redTitle(ctx.lang), body: `${body}\n\n---\n_${tr(ctx, 'footer')}_${ctx.ownOnly ? `\n${OWN_MARKER}` : ''}`, labels: [RED_LABEL] };
}

export const redComment = (ctx) => [tr(ctx, 'stillRed'), ...details(ctx)].join('\n');
export const greenComment = (ctx) => [tr(ctx, 'greenComment'), `- ${tr(ctx, 'dCommit')}: ${ctx.commitUrl ? `[\`${ctx.short}\`](${ctx.commitUrl})` : `\`${ctx.short || '?'}\``}`, `- ${tr(ctx, 'greenRun')}: ${ctx.runUrl || tr(ctx, 'noUrl')}`].join('\n');

/** Otevřená issue (ne PR) se štítkem master-red; první = nejstarší číslo. */
export async function findOpenRed(gh, { ownOnly = false } = {}) {
  const open = await gh.paginate(`/issues?state=open&labels=${encodeURIComponent(RED_LABEL)}`);
  return open.filter((i) => !i.pull_request && (!ownOnly || String(i.body ?? '').includes(OWN_MARKER))).sort((a, b) => a.number - b.number)[0] ?? null;
}

async function ensureLabel(gh, ctx) {
  try {
    await gh.call('GET', `/labels/${RED_LABEL}`);
  } catch (e) {
    if (e.status !== 404) throw e;
    await gh.call('POST', '/labels', { name: RED_LABEL, color: 'B60205', description: tr(ctx, 'labelDescription') });
  }
}

/** Červená: založí issue, nebo doplní otevřené. @returns { number, created } */
export async function recordRed(gh, ctx) {
  await ensureLabel(gh, ctx);
  const open = await findOpenRed(gh, ctx);
  if (open) {
    await gh.call('POST', `/issues/${open.number}/comments`, { body: redComment(ctx) });
    return { number: open.number, created: false };
  }
  const p = issuePayload(ctx);
  const issue = await gh.call('POST', '/issues', { title: p.title, body: p.body, labels: p.labels });
  return { number: issue.number, created: true };
}

/** Zelená: otevřené issue okomentuje a zavře. @returns číslo zavřeného issue, nebo null (nebylo co zavírat) */
export async function recordGreen(gh, ctx) {
  const open = await findOpenRed(gh, ctx);
  if (!open) return null;
  await gh.call('POST', `/issues/${open.number}/comments`, { body: greenComment(ctx) });
  await gh.call('PATCH', `/issues/${open.number}`, { state: 'closed', state_reason: 'completed' });
  return open.number;
}

/**
 * MINUTY-3 (#717): job Hlášení běží na vlastním runneru a nesmí číst data z payloadu události (github.event.head_commit.*), proto se autor a titulek
 * commitu doptají přes API. Doplní jen to, co chybí (env COMMIT_* má přednost); chyba API nic neshodí (hlášení bez titulku je pořád hlášení).
 */
export async function enrichCommit(ctx, getGh, log = console.log) {
  if (!ctx.sha || (ctx.login && ctx.subject)) return ctx;
  try {
    const c = await getGh().call('GET', `/commits/${ctx.sha}`);
    ctx.login ||= sanitizeLogin(c?.author?.login);
    ctx.subject ||= sanitizeSubject(c?.commit?.message);
  } catch (e) {
    log(`::warning::Autora a titulek commitu se nepodařilo zjistit: ${String(e.message).split('\n')[0].slice(0, 120)}`);
  }
  return ctx;
}

/**
 * Celé hlášení jednoho běhu. gh = klient GitHubu (nebo funkce, která ho vytvoří a může vyhodit chybu), send = notify(text).
 * @returns { verdict, issue, notified, apiError }  (pro testy a souhrn)
 */
export async function report({ ctx, getGh, send, log = console.log }) {
  const verdict = verdictOf(ctx.result);
  if (verdict === 'ignore') {
    log(`Hlídač masteru: výsledek brány „${ctx.result || '?'}“ → nic se nehlásí (zrušený nebo přeskočený běh; verdikt dá novější běh).`);
    return { verdict, issue: null, notified: false, apiError: null };
  }
  let apiError = null;
  if (verdict === 'red') {
    await enrichCommit(ctx, getGh, log);
    let issue = null;
    try { issue = await recordRed(getGh(), ctx); } catch (e) { apiError = e.message; log(`::warning::Issue ${RED_LABEL} se nepodařilo zapsat: ${e.message}`); }
    await send(redMessage(ctx, issue, apiError), { detail: redDetail(ctx, issue, apiError) });
    return { verdict, issue, notified: true, apiError };
  }
  let closed = null;
  try { closed = await recordGreen(getGh(), ctx); } catch (e) { apiError = e.message; log(`::warning::Issue ${RED_LABEL} se nepodařilo zavřít (nebo zjistit, jestli je otevřené): ${e.message}`); }
  if (closed == null) {
    // Bez otevřeného issue (nebo když ho nešlo zjistit) se neposílá nic — žádný spam každý zelený push.
    log(apiError ? 'Hlídač masteru: zelená, ale stav issue se nepodařilo zjistit → nic se neposílá.' : 'Hlídač masteru: zelená a žádné otevřené master-red → nic se neposílá.');
    return { verdict, issue: null, notified: false, apiError };
  }
  await send(greenMessage(ctx, closed), { detail: tr(ctx, 'commitLine', { line: commitLine(ctx) }) });
  return { verdict, issue: { number: closed, created: false }, notified: true, apiError };
}

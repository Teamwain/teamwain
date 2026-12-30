// Ported from <upstream> scripts/ops/lib/canary.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md). Port change (T2l4): the canary (label, file, `Refs #`, line format) is project data (`dispatch.label.canary`, label-rules.mjs), the base branch, the repo and the time zone
// are parameters (no `master` / `Europe/Prague` in the code); the producer refuses to run when the project's line format does not match the line it writes. Everything else 1:1.
// canary — HLIDAC-TOKU-3A (#1559): výrobce kanárka Teamwain (`node core/dispatch/canary.mjs --ostre|--dry-run`),
// jen ve workflowu kanárka s `github.token`. Kanárek = syntetické docs PR, které 2× denně projde celou cestou (podpis Dispečerem →
// review-sha → kapitán → sloučení). Podpis přesného diffu je v dispatch-label.mjs (canaryProblems), hlídač stání v stall-watch.mjs (canaryWatchStep),
// průlet v factory-metrics.mjs. Tento soubor do Dispečera nikdo neimportuje (mimo riskB.trustClosure).
// 🔴 Žádná hodnota z textu PR / issue se nepoužije v příkazu ani zápisu; PR a commit mají pevný text a čas běhu.

import { pathToFileURL } from 'node:url';
import { DEFAULT_TIME_ZONE } from '#core/train/window.mjs';
import { labelRulesOf } from './label-rules.mjs';
import { loadDispatchConfig } from '#core/config/dispatch.mjs';
import { loadProjectConfig } from '#core/config/index.mjs';
import { emit } from '#core/protocol/tokens.mjs';
import { githubAddresses } from '#core/github/host.mjs';

export const CANARY_HOURS = Object.freeze([9, 15]);
export const LINE_PREFIX = 'poslední průlet: ';

/** Řádek průletu pro čas `iso` (ISO 8601 UTC). */
export const canaryLine = (iso) => `${LINE_PREFIX}${new Date(iso).toISOString()}`;

/** Části data a hodiny v pásmu projektu. */
export function zoneParts(d, timeZone = DEFAULT_TIME_ZONE) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
    .formatToParts(d).map((x) => [x.type, x.value]));
  return { ymd: `${p.year}${p.month}${p.day}`, hour: Number(p.hour), hh: p.hour };
}
export const branchName = (d, timeZone = DEFAULT_TIME_ZONE) => { const p = zoneParts(d, timeZone); return `canary/${p.ymd}-${p.hh}`; };

/** Těla PR kanárka (pevný text, jen čas). */
export const canaryTitle = (iso) => `KANAREK: průlet Teamwain ${iso.slice(0, 16)}Z`;
export const canaryBody = (iso, { file, refs, label, lang }) => [
  `Refs #${refs}`, '',
  emit('heading.report', lang),
  `Syntetický kanárek HLIDAC-TOKU-3A (#1559): mění jen jeden řádek \`${file}\` na \`${LINE_PREFIX}${iso}\`. Podpis dává Dispečer skriptem (přesný diff), sloučí kapitán jako docs PR.`,
  'Co v zadání chybělo nebo nesedělo: nic (automatický běh).', '',
  '## Zapojení', `- zapojeno: workflow kanárka → podpis \`dispatch-label.mjs\` → kapitán; vidět: PR se štítkem \`${label}\`, řádek „Kanárek“ v metrikách stavu.`,
].join('\n');

/**
 * Výrobce: nejvýš 1 otevřený kanárek; jen v hodinách CANARY_HOURS (pásmo projektu) u plánu. `api(method, path, body)` = REST nad repem. `rules` = labelRulesOf(dispatch.label) s kanárkem, `base` = výchozí větev.
 * @returns {Promise<{ action: 'skip'|'alarm'|'plan'|'created', text: string, pr?: number }>}
 */
export async function produceCanary({ api, rules, base, now = new Date(), live = false, scheduled = false, timeZone = DEFAULT_TIME_ZONE }) {
  const k = rules?.canary;
  if (!k) throw new Error('kanárek není v datech projektu (dispatch.label.canary)');
  if (typeof base !== 'string' || base === '') throw new Error('chybí výchozí větev (base)');
  if (!k.lineRe.test(canaryLine(now.toISOString()))) throw new Error('lineRe kanárka v datech projektu nesedí na řádek, který výrobce píše');
  const open = ((await api('GET', `/issues?labels=${encodeURIComponent(k.label)}&state=open&per_page=10`)) ?? []).filter((i) => i.pull_request);
  if (open.length) return { action: 'alarm', text: `starší kanárek PR #${open[0].number} je otevřený — nový se nevyrobí` };
  if (scheduled && !CANARY_HOURS.includes(zoneParts(now, timeZone).hour)) return { action: 'skip', text: `mimo hodiny ${CANARY_HOURS.join(' / ')} (${timeZone})` };
  const iso = now.toISOString();
  const branch = branchName(now, timeZone);
  const plan = `větev ${branch}, řádek „${LINE_PREFIX}${iso}“, draft PR „${canaryTitle(iso)}“ se štítkem ${k.label}`;
  if (!live) return { action: 'plan', text: `dry-run: ${plan}` };
  const baseRef = await api('GET', `/git/ref/heads/${base}`);
  await api('POST', '/git/refs', { ref: `refs/heads/${branch}`, sha: baseRef.object.sha });
  const cur = await api('GET', `/contents/${k.file}?ref=${encodeURIComponent(branch)}`);
  const text = Buffer.from(String(cur.content ?? ''), 'base64').toString('utf8');
  const lines = text.split('\n');
  const idx = lines.findIndex((l) => k.lineRe.test(l));
  if (idx < 0 || lines.filter((l) => k.lineRe.test(l)).length !== 1) throw new Error('soubor kanárka nemá právě jeden řádek průletu');
  lines[idx] = `${LINE_PREFIX}${iso}`;
  await api('PUT', `/contents/${k.file}`, { message: `KANAREK: průlet ${iso}`, content: Buffer.from(lines.join('\n')).toString('base64'), sha: cur.sha, branch });
  const pr = await api('POST', '/pulls', { title: canaryTitle(iso), head: branch, base, body: canaryBody(iso, k), draft: true });
  await api('POST', `/issues/${pr.number}/labels`, { labels: [k.label] });
  return { action: 'created', text: `vytvořen kanárek PR #${pr.number} (${plan})`, pr: pr.number };
}

/** REST klient tokenu workflowu (jen rozhraní GitHubu, repo z GITHUB_REPOSITORY). */
function restClient(token, repo) {
  const { api } = githubAddresses();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? '')) throw new Error('GITHUB_REPOSITORY chybí');
  return async (method, path, body) => {
    const res = await fetch(`${api}/repos/${repo}${path}`, {
      method, headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) throw new Error(`${method} ${path.split('?')[0]} → HTTP ${res.status}`);
    return res.status === 204 ? null : res.json();
  };
}

async function main(argv, env) {
  const live = argv.includes('--ostre');
  if (!live && !argv.includes('--dry-run')) { console.error('použití: canary.mjs --ostre | --dry-run'); return 2; }
  if (!env.GITHUB_TOKEN) { console.error('❌ chybí GITHUB_TOKEN'); return 2; }
  const config = loadProjectConfig();
  const rules = labelRulesOf(loadDispatchConfig().label);
  const r = await produceCanary({ api: restClient(env.GITHUB_TOKEN, env.GITHUB_REPOSITORY), rules, base: config.project.defaultBranch, timeZone: config.project.timezone, live, scheduled: env.EVENT_NAME === 'schedule' });
  console.log(`${r.action === 'alarm' ? '::warning::🐤 ' : '🎯 '}kanárek: ${r.text}`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2), process.env).then((c) => { process.exitCode = c; }, (err) => { console.error(`❌ kanárek: ${String(err?.message ?? err).slice(0, 200)}`); process.exitCode = 1; });
}

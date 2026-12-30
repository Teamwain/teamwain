// Ported from <upstream> scripts/release/newfn-request.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// DEPLOY-AUTO-3 upstream (#958, řez 2): jedna žádost o klepnutí na dávku nových funkcí a její vyřízení. Logika a bezpečnost: core/train/newfn-approval.mjs (vzor SHIP-B-1/2).
//   --request         (po sloučeních, checkout výchozí větve): nové funkce z evidence → pending status na SHA větve + JEDNA žádost přes `approve.deliver` (kind `newfn`). Pro stejný seznam s živou žádostí nic.
//                     Prostředí: GH_TOKEN, RELEASE_APPROVAL_HMAC_KEY. Selhání doručení / chybějící klíč → zpráva přes `notify`.
//   --tap             (tap workflow po klepnutí): vstupy (action, sha, run, nonce) ze souboru události ($GITHUB_EVENT_PATH, nonce nesmí do `env:` ani do logu — SHIP-B-2), ověří ZNOVU s klíčem, seznam z gitu
//                     na vázaném SHA, zapíše terminální status a výstupy `approved`, `names`, `h` pro job `run` (newfn-run).
//   --settle-failed   (#1084 upstream, bod 6): nasazení schváleného seznamu selhalo → `error` na SHA žádosti (jen když je poslední status náš `success`); kapitán pak pošle novou žádost. Bez klíče.
//   --names-at <sha>  jen vypíše seznam nových funkcí na daném SHA (simulace / review).
// Zobecnění: seznam kandidátů dává deploy adaptér (`newFunctions`, čte přes git na daném ref), výchozí větev a jména workflow jsou data projektu, doručení jen přes adapter `approve`, zprávy jen přes `notify`.
import { parseArgs, outputsTo, summaryTo, runUrlOf, clientOf, loadNotify, loadApprove, makeNotify, announceSettled } from './common.mjs';
import { loadTrainContext } from './context.mjs';
import { loadDeploy, adapterCtx } from './window-common.mjs';
import { readDispatchInputs } from '#core/train/dispatch-inputs.mjs';
import { checkEnvironment } from '#core/train/workflows-path.mjs';
import { makeGit } from '#core/merge/conflict-resolve.mjs';
import { NF_KEY_NAME, NF_MAX_FUNCTIONS, parseTapInputs, requestApproval, applyTap, tapMessage, settleFailed } from '#core/train/newfn-approval.mjs';

/** Seznam do žádosti: kandidáti abecedně, nejvýš NF_MAX_FUNCTIONS (zbytek příště). Stejné pravidlo pro žádost i pro tap (otisk). */
export function requestNames(candidates) {
  return { names: candidates.slice(0, NF_MAX_FUNCTIONS), more: Math.max(0, candidates.length - NF_MAX_FUNCTIONS) };
}

/** Čtečka souboru na commitu `ref` (git show, nic z pracovního stromu); chyba čtení = výjimka (fail closed). */
export const gitReader = (git, ref) => async (path) => git(['show', `${ref}:${path}`]).stdout;

/** Nové funkce podle evidence na commitu `ref` (adaptér deploy, `newFunctions`); adaptér bez ní = chyba (nasazení nových funkcí se tímto adaptérem nepodporuje). */
export async function candidatesAt({ deploy, actx, git, ref }) {
  if (typeof deploy?.newFunctions !== 'function') throw new Error('deploy adaptér neumí nové funkce (newFunctions) — žádost se neposílá');
  const r = await deploy.newFunctions({ ctx: actx, read: gitReader(git, ref) });
  if (!Array.isArray(r?.candidates)) throw new Error('deploy adaptér vrátil neplatný seznam nových funkcí');
  return r.candidates;
}
export const namesAtRef = async (args) => requestNames(await candidatesAt(args)).names;

const clipMsg = (e) => String(e?.message ?? e).slice(0, 160);

async function request({ env, ctx, gh, key, notify, approve, deploy, git, summary }) {
  const actx = adapterCtx(ctx, env, {});
  const sha = git(['rev-parse', 'HEAD']).stdout.trim();
  const all = await candidatesAt({ deploy, actx, git, ref: 'HEAD' });
  const { names, more } = requestNames(all);
  if (!names.length) { console.log('Nové funkce: žádné — žádost se neposílá.'); summary('### Nové funkce\nžádné'); return 0; }
  const runUrl = runUrlOf(env);
  const r = await requestApproval(gh, {
    names, more, sha, key, runId: env.GITHUB_RUN_ID, runUrl, branch: ctx.defaultBranch, tapWorkflow: ctx.names.newFnTapWorkflow, envName: ctx.names.environment, repo: gh.repo,
    namesAt: (ref) => namesAtRef({ deploy, actx, git, ref }), deliver: (req) => approve.deliver(req),
  });
  console.log(`žádost o klepnutí (nové funkce ${names.join(', ')}): ${r.status}${r.reason ? ` — ${r.reason}` : ''}`);
  summary(`### Nové funkce — žádost o klepnutí\n${r.status}: ${names.join(', ')}${r.reason ? ` (${r.reason})` : ''}`);
  if (r.status === 'nokey' || r.status === 'unsent') await notify(`🟡 Žádost o klepnutí na nové funkce ${names.join(', ')} se neposlala (${r.reason}) → napište to své AI`, { level: 'warn' });
  return 0;
}

async function tap({ env, deps, ctx, gh, key, notify, deploy, git, summary }) {
  const actx = adapterCtx(ctx, env, {});
  const inputs = readDispatchInputs(env.GITHUB_EVENT_PATH ?? '');
  if (inputs.nonce) console.log(`::add-mask::${inputs.nonce}`);
  const input = parseTapInputs(inputs);
  if (!input) { console.error('Neplatné vstupy klepnutí (action, sha, run, nonce) v souboru události.'); return 2; }
  const e = await checkEnvironment(gh, { names: ctx.names, defaultBranch: ctx.defaultBranch });
  if (!e.ok || !key || key.length < 32) { console.log(`Klepnutí se nepoužilo — ${e.ok ? `chybí secret ${ctx.names.hmacSecret}` : e.reason}`); return 1; }
  const runUrl = runUrlOf(env);
  const tapWorkflow = ctx.names.newFnTapWorkflow;
  const usedBefore = async (run) => {
    const runs = await gh.call('GET', `/actions/workflows/${encodeURIComponent(tapWorkflow)}/runs?event=workflow_dispatch&per_page=100`);
    return (runs?.workflow_runs ?? []).some((x) => String(x.id) !== String(env.GITHUB_RUN_ID) && String(x.display_title ?? '').includes(` r=${run} `));
  };
  const onMaster = async (sha) => git(['merge-base', '--is-ancestor', sha, 'HEAD'], { allowFail: true }).code === 0;
  const r = await applyTap(gh, { ...input, key, runUrl, usedBefore, onMaster, namesAt: (sha) => namesAtRef({ deploy, actx, git, ref: sha }) });
  console.log(`klepnutí ${input.action}: ${r.ok ? `ok (${r.names.join(', ')})` : `nepoužito — ${r.reason}`}`);
  const text = tapMessage(r);
  summary(`### Klepnutí (nové funkce, ${input.action})\n${text}`);
  // Druhé klepnutí na vyřízenou žádost vlastníka neruší (jen log a souhrn).
  // POUCENI(#1538 upstream): potvrzení klepnutí je odpověď schvalovateli, nesmí se zahodit.
  if (r.ok || !/^už vyřízeno/.test(r.reason)) await notify(text, { detail: runUrl, level: 'info' });
  const approved = r.ok && r.action === 'approve';
  outputsTo(env)({ approved: String(approved), names: approved ? r.names.join(',') : '', h: approved ? r.h : '' });
  // Odmítnuté klepnutí končí taky 0, ale žádost na GitHubu dál čeká: vyřízená je jen po zápisu (`r.ok`).
  if (r.ok) await announceSettled({ kind: 'newfn', nonce: input.nonce, ctx, env, deps });
  return 0;
}

export async function main({ argv, env, deps = {} }) {
  const { flag, opt } = parseArgs(argv);
  const mode = ['--request', '--tap', '--settle-failed', '--names-at'].find((m) => flag(m));
  if (!mode) { console.error('Použití: newfn-request --request | --tap | --settle-failed | --names-at <sha>'); return 2; }
  // POUCENI(#616 upstream): klíč se po načtení smaže z prostředí dřív, než se spustí git.
  const key = env[NF_KEY_NAME] ?? '';
  delete env[NF_KEY_NAME];
  const gh = clientOf(deps, env);
  const ctx = await loadTrainContext({ gh, env, root: deps.root, readRef: deps.readRef });
  const summary = summaryTo(env);
  const git = deps.git ?? makeGit(adapterCtx(ctx, env, deps).root, {});
  if (mode === '--settle-failed') {
    const r = await settleFailed(gh, { sha: readDispatchInputs(env.GITHUB_EVENT_PATH ?? '').sha, runUrl: runUrlOf(env) });
    console.log(`neúspěšné nasazení → ${r.written ? 'error zapsán' : 'nic se nezapsalo'}: ${r.reason}`);
    return 0;
  }
  const deploy = await loadDeploy(ctx, deps);
  if (mode === '--names-at') {
    try { console.log((await namesAtRef({ deploy, actx: adapterCtx(ctx, env, deps), git, ref: opt('--names-at', 'HEAD') })).join(',') || '(žádné)'); return 0; } catch (e) { console.error(`❌ ${clipMsg(e)}`); return 1; }
  }
  const notify = makeNotify(await loadNotify(ctx.project, deps));
  const approve = mode === '--request' ? await loadApprove(ctx.project, deps) : null;
  const args = { env, deps, ctx, gh, key, notify, approve, deploy, git, summary };
  return mode === '--request' ? request(args) : tap(args);
}

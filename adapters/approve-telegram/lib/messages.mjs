// Ported from <upstream> scripts/release/lib/b-approval.mjs (requestMessage) and workflows-approval.mjs (approvalMessage) @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md).
// Differences: the repository comes from the request (`request.repo`), not from a constant. TG-1 rules: verdict first, one action, the PR link is COMPOSED FROM THE NUMBER,
// never a PR title or author (text of the PR author must not reach a message that carries an approval button).
import { t } from '#core/i18n/index.mjs';
import { clip } from '#core/messages/pr-ref.mjs';
import { requestLines } from '#core/mobile/question.mjs';

const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const prUrl = (repo, n) => `https://github.com/${REPO_RE.test(String(repo)) ? repo : 'invalid/repo'}/pull/${Number(n)}`;

/** TG-1 request for the B approval: `items` = [{ n, what, verdict }]. */
export function requestMessage(items, { repo, more = 0 } = {}) {
  const lines = [`🟡 Schválit ${items.length} ${items.length === 1 ? 'změnu' : items.length < 5 ? 'změny' : 'změn'} řídicího systému? Jedno klepnutí na celý seznam`];
  for (const it of items) lines.push(`#${Number(it.n)} — ${clip(it.what, 90)} — recenze: ${clip(it.verdict, 40)} ${prUrl(repo, it.n)}`);
  if (more > 0) lines.push(`Dalších ${Number(more)} počká na příští žádost.`);
  lines.push('Platí 24 h. Schválí se jen tyto verze; po novém commitu PR ze seznamu vypadne.');
  return lines.join('\n');
}

/** Request for a PR that changes a workflow: verdict 🟡, the PR number and link, a short sha, validity. No title, no author. */
export function approvalMessage({ n, sha, repo }) {
  const num = Number(n);
  return [
    `🟡 Schválit sloučení? #${num} mění workflow`,
    prUrl(repo, num),
    `Brána zelená (${String(sha).slice(0, 12)}). Sloučí se jen tahle verze.`,
    'Platí 24 h. Neschválíš-li, nic se nestane; kapitán PR vezme znovu v dalším okně.',
  ].join('\n');
}

// ── T2g4b3: the request for a list of NEW FUNCTIONS ──────────────────────────────────────────────────────────────────────────────────────────
// Ported from <upstream> scripts/release/lib/newfn-approval.mjs (requestMessage, parseFunctionsLine, NF_FUNCTIONS_LINE, NF_MAX_FUNCTIONS) @ 8de3c4039e59f2457559709d3d91b41a889656c7.
// TG-1: the verdict first, the line `Funkce: a, b, c` (a receiver of the tap builds the list from it and checks it against the hash `h` of the request), validity, one action = the buttons.
// The names come from the evidence on the default branch (never from a PR title).
export const NF_FUNCTIONS_LINE = 'Funkce: ';
/** Same cap as the core's NF_MAX_FUNCTIONS (core/train/newfn-approval.mjs; a test keeps them equal): the whole list goes in ONE run, a longer list = more requests. */
export const NF_MAX_FUNCTIONS = 6;
const NAME_RE = /^[A-Za-z0-9_]{1,63}$/;

export function newFnRequestMessage(names, { sha, more = 0, workflow = 'deploy-new-fn.yml' } = {}) {
  const n = names.length;
  return [
    `🟡 Nasadit ${n} ${n === 1 ? 'novou funkci' : n < 5 ? 'nové funkce' : 'nových funkcí'}? Jedno klepnutí na celý seznam`,
    `${NF_FUNCTIONS_LINE}${names.join(', ')}`,
    ...(more > 0 ? [`Dalších ${Number(more)} přijde v příští žádosti.`] : []),
    `Větev ${String(sha).slice(0, 12)} · platí 12 h · nasazení postupně workflowem ${clip(workflow, 60)}`,
  ].join('\n');
}

/** The line `Funkce: a, b` of a message -> names (null = an invalid shape: no line, more than the cap, an odd name or a duplicate). */
export function parseFunctionsLine(text) {
  const line = String(text ?? '').split('\n').find((l) => l.startsWith(NF_FUNCTIONS_LINE));
  if (!line) return null;
  const names = line.slice(NF_FUNCTIONS_LINE.length).split(',').map((s) => s.trim());
  if (!names.length || names.length > NF_MAX_FUNCTIONS || names.some((x) => !NAME_RE.test(x)) || new Set(names).size !== names.length) return null;
  return names;
}

/** T95c2 (#924): the request for the release of a mobile version. Only checked values and a link get here, never a title or an author. */
export const releaseRequestMessage = (request) => requestLines(request).join('\n');
export const releaseButtons = (lang) => ({ approve: t('mobile.request.approve', {}, lang), reject: t('mobile.request.reject', {}, lang) });

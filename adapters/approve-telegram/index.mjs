// approve-telegram: delivers approval requests to Telegram (inline buttons) and turns a tap (`callback_data`) back into { kind, action, nonce, prs }.
// Ported from <upstream> scripts/release/lib/{b-approval,workflows-approval}.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - the Telegram parts listed in docs/rozhodnuti/T2c2a-schvalovani.md.
// The adapter NEVER verifies or computes an HMAC: the core generates the button nonces (`request.tokens`), writes their fingerprints to commit statuses and re-verifies
// every tap (applyTap / verifyApproval). Fail closed: anything that cannot be delivered exactly as asked is `{ sent: false, error }`.
// Credentials: environment variables named in adapterOptions['notify-telegram'] (shared with notify-telegram; this adapter sends through its client).
import { APPROVAL_KINDS } from '#core/adapters/contract.mjs';
import { VERSION_RE, isPlatform } from '#core/mobile/constants.mjs';
import { announceRequest } from '#core/events/send.mjs';
import { createNotifyTelegram } from '#adapters/notify-telegram/index.mjs';
import { NONCE_RE, callbackDataOf, fitPrs, newFnKeyboard, parseCallbackData, parseNewFnCallback, parseReleaseCallback, releaseKeyboard, requestKeyboard, workflowsKeyboard } from './lib/callback.mjs';
import { ownerName } from '#core/dispatch/owner-names.mjs';
import { NF_MAX_FUNCTIONS, approvalMessage, newFnRequestMessage, releaseButtons, releaseRequestMessage, requestMessage } from './lib/messages.mjs';

// T2l4: `request` / `verify` of the step approvals (level B, `/schvaluji`) stay FAIL CLOSED. The upstream step approval (HMAC of the step in the commit status, ledger of requests) does not run through the modules ported in T2l4
// (state issue, bot commands, signing of the B reviewer, canary), so there is nothing to wire; the decision and the open item are in docs/rozhodnuti/T2l4-stav-ovladani.md.
export const NO_STEP_APPROVAL = 'step approvals (level B, /schvaluji) are not available over Telegram in this adapter (they need the Dispečer ledger, T2l / #54) - nothing was approved';
const SHA_RE = /^[0-9a-f]{40}$/;
const NF_NAME_RE = /^[A-Za-z0-9_]{1,63}$/;
/** Kinds this adapter delivers: the contract's kinds + `newfn` (T2g4b3, the list of new functions; not in the contract list, the core and the adapter agree on it). */
const KINDS = [...APPROVAL_KINDS, 'newfn'];

/** Validates what the core hands over; returns an error string or null. */
function problem(req) {
  if (!req || typeof req !== 'object' || !KINDS.includes(req.kind)) return 'unknown approval kind';
  if (req.kind === 'newfn') {
    const names = req.names;
    if (!Array.isArray(names) || !names.length) return 'nothing to deliver (no function names)';
    if (names.length > NF_MAX_FUNCTIONS || names.some((x) => !NF_NAME_RE.test(String(x))) || new Set(names).size !== names.length) return `a newfn request carries 1-${NF_MAX_FUNCTIONS} different function names`;
    if (!SHA_RE.test(String(req.sha ?? ''))) return 'a newfn request carries the sha of the request';
    if (!NONCE_RE.test(String(req.tokens?.approve ?? '')) || !NONCE_RE.test(String(req.tokens?.reject ?? '')) || req.tokens.reject === req.tokens.approve) return 'invalid approve / reject token';
    return null;
  }
  if (req.kind === 'release') {
    if (!VERSION_RE.test(String(req.version ?? '')) || !SHA_RE.test(String(req.sha ?? '')) || !/^[\w./+-]{1,60}$/.test(String(req.tag ?? ''))) return 'a release request carries a version, a tag and a sha';
    if (!Array.isArray(req.platforms) || !req.platforms.length || !req.platforms.every(isPlatform)) return 'a release request carries the platforms';
    if ([req.inFiles, req.higher].some((v) => v !== undefined && v !== null && !VERSION_RE.test(String(v)))) return 'a release request carries only real version numbers';
    if (req.compareUrl !== undefined && !String(req.compareUrl).startsWith(`https://github.com/${req.repo}/compare/`)) return 'a release request links only to its own repository';
    return NONCE_RE.test(String(req.tokens?.approve ?? '')) && NONCE_RE.test(String(req.tokens?.reject ?? '')) && req.tokens.reject !== req.tokens.approve ? null : 'invalid approve / reject token';
  }
  if (!Array.isArray(req.items) || !req.items.length) return 'nothing to deliver (no items)';
  if (!req.items.every((it) => Number.isInteger(it?.n) && it.n > 0)) return 'invalid PR number in items';
  if (!NONCE_RE.test(String(req.tokens?.approve ?? ''))) return 'invalid approve token';
  if (req.kind === 'b' && (!NONCE_RE.test(String(req.tokens?.reject ?? '')) || req.tokens.reject === req.tokens.approve)) return 'invalid reject token';
  if (req.kind === 'workflows' && (req.items.length !== 1 || !SHA_RE.test(String(req.items[0].sha ?? '')))) return 'a workflows request carries exactly one PR with its sha';
  return null;
}

/** `owner` = the shown name of the owner (project data: `names.owner` → first of `trust.actors` → neutral default; owner-names.mjs). */
export function createApproveTelegram({ notify = createNotifyTelegram(), owner = ownerName(), config, env, fetchImpl } = {}) {
  return {
    kind: 'approve',
    name: 'telegram',
    async request({ level, subject }) {
      return { state: 'denied', message: `level ${level} "${subject}": ${NO_STEP_APPROVAL}` };
    },
    async verify({ level, subject }) {
      return { ok: false, code: 2, message: `level ${level} "${subject}": ${NO_STEP_APPROVAL}` };
    },
    denialMessage(code, level, subject, detail = '') {
      if (code === 2) return `❌ chybí schválení: /schvaluji ${subject}`;
      if (code === 3) return `❌ krok ${subject}: jen ${owner} mimo systém — automatika ho neprovede`;
      return `❌ schválení kroku ${subject} nejde ověřit (kód ${code})${detail ? `: ${detail}` : ''} — nic neprovedeno`;
    },
    /** @param request ApprovalDelivery (core/adapters/contract.mjs); @param ctx { config, env, now } for the options and the environment. */
    async deliver(request, ctx = {}) {
      const issuedAt = Math.floor(Date.now() / 1000);
      const bad = problem(request);
      if (bad) return { sent: false, error: bad };
      let text, replyMarkup;
      if (request.kind === 'newfn') {
        text = newFnRequestMessage(request.names, { sha: request.sha, more: request.more });
        replyMarkup = newFnKeyboard(request.tokens, request.sha);
      } else if (request.kind === 'release') {
        text = releaseRequestMessage(request);
        replyMarkup = releaseKeyboard(request.tokens, request.sha, releaseButtons(request.lang));
      } else if (request.kind === 'b') {
        const prs = fitPrs(request.items.map((it) => it.n));
        // The button carries every PR of the request or nothing: a PR left out would stay pending without any way to approve it.
        if (prs.length !== new Set(request.items.map((it) => it.n)).size) return { sent: false, error: 'the PR numbers do not fit into one button (callback_data is at most 64 bytes)' };
        const items = [...request.items].sort((a, b) => a.n - b.n);
        text = requestMessage(items, { repo: request.repo, more: request.more });
        replyMarkup = requestKeyboard(request.tokens, prs);
      } else {
        const [it] = request.items;
        text = approvalMessage({ n: it.n, sha: it.sha, repo: request.repo });
        replyMarkup = workflowsKeyboard(it.n, request.tokens.approve);
      }
      const links = request.runUrl ? [String(request.runUrl)] : [];
      const res = await notify.send({ level: 'warn', text, links, replyMarkup, silent: false }, ctx);
      // T94c: the signed copy for the project's own dashboard, only after the buttons were delivered (an undelivered request is closed by the core). It never throws and its outcome changes nothing here.
      if (res.sent) await announceRequest(request, issuedAt, { config: ctx.config ?? config, env: ctx.env ?? env, fetchImpl });
      return res.sent ? { sent: true, ...(res.ref ? { ref: res.ref } : {}) } : { sent: false, error: res.error ?? res.reason ?? 'not delivered' };
    },
    /** A tap from Telegram (bare `callback_data`, `callback_query` or update) → { kind, action, nonce, prs } | { kind: 'newfn' | 'release', action, nonce, sha } | null. */
    parseResponse(raw) {
      const data = callbackDataOf(raw);
      return parseCallbackData(data) ?? parseNewFnCallback(data) ?? parseReleaseCallback(data);
    },
  };
}

export default createApproveTelegram();
/** Loader hook (core/adapters/load.mjs): bound to the project config (the shared options of notify-telegram). */
export const create = (config) => createApproveTelegram({ config, notify: createNotifyTelegram({ config }), owner: ownerName({ names: config?.names, actors: config?.trust?.actors }) });

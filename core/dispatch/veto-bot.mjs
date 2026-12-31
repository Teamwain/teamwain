// Ported from <upstream> scripts/ops/lib/veto-bot.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - VETO-B2-2 (#1007): `/veto_N` of the bot → status `failure` in `release-train/b-reject`.
// A status cannot be deleted; the captain reads it through `rejectSeen` (VETO-B2-4/5). The sender is authorised by the caller (the adapter). Writes only through `statusWriter` (core/approval/recenzent-signer.mjs).
// Port change (T2l4): the description of the status names the owner from data (`owner`, owner-names.mjs), not a first name; the chat service is not named.
import { REJECT_CONTEXT, epochOf } from '#core/approval/recenzent-sign.mjs';
import { DEFAULT_OWNER_NAME } from './owner-names.mjs';

const VETO_RE = /^\/veto(?:_| )([1-9]\d{0,6})(?:@[A-Za-z0-9_]+)?$/;
const UNVETO_RE = /^\/unveto(?:_| )([1-9]\d{0,6})(?:@[A-Za-z0-9_]+)?$/;
const SHA_RE = /^[0-9a-f]{40}$/;
const short = (sha) => String(sha).slice(0, 7);

/** `/veto_N`, `/veto N`, `/veto_N@bot` → N; anything else (also extra spaces) → null. */
export function parseVetoCommand(text) {
  const m = typeof text === 'string' ? VETO_RE.exec(text) : null;
  return m ? Number(m[1]) : null;
}

/** `/unveto_N`, `/unveto N`, `/unveto_N@bot` → N; anything else (`/unveto_0`, `/unveto_N extra`) → null. Text → number only, nothing is written. */
export function parseUnvetoCommand(text) {
  const m = typeof text === 'string' ? UNVETO_RE.exec(text) : null;
  return m ? Number(m[1]) : null;
}

/** Description of the b-reject status (`t=` = epoch seconds; the shown owner is data). */
export const vetoDescription = (now, owner = DEFAULT_OWNER_NAME, tail = null) => `🚫 veto: ${owner} (bot) · ${tail ?? `t=${epochOf(now)}`}`;

/**
 * Writes the veto to every SHA of the records for PR `n` (issued or signed within 24 h) and to the current head (`GET /pulls/N`).
 * @returns {{ reply: string, written: string[], unwritten: string[] }} - `unwritten` = SHAs to retry
 */
export async function applyVeto({ gh, writer, state, n, now, owner = DEFAULT_OWNER_NAME }) {
  const nowMs = now.getTime();
  const recent = (r) => [r?.issuedAt, r?.signedAt].some((ts) => typeof ts === 'string' && nowMs - Date.parse(ts) < 86_400_000);
  const shas = new Set((state?.records ?? []).filter((r) => r?.pr === n && recent(r) && SHA_RE.test(r?.sha ?? '')).map((r) => r.sha));
  let headErr = null;
  let head = null;
  try {
    const pull = await gh.call('GET', `/pulls/${n}`);
    head = pull?.head?.sha;
    if (typeof head === 'string' && SHA_RE.test(head)) shas.add(head);
    else head = null;
  } catch (err) {
    if (err?.status !== 404) headErr = err?.status ?? '?';
  }
  if (shas.size === 0 && headErr === null) return { reply: `⚠️ #${n}: nic k vetu`, written: [], unwritten: [] };
  const description = vetoDescription(now, owner);
  const written = [];
  const unwritten = [];
  const codes = [];
  for (const sha of shas) {
    try {
      await writer.post(sha, { state: 'failure', context: REJECT_CONTEXT, description, target_url: `https://github.com/${gh.repo}/pull/${n}` });
      written.push(sha);
    } catch (err) {
      unwritten.push(sha);
      codes.push(err?.status ?? '?');
    }
  }
  if (unwritten.length === 0 && headErr === null) {
    return { reply: `✅ Veto zapsáno: #${n} (${short(head ?? written[0])}) — kapitán nesloučí`, written, unwritten };
  }
  const why = headErr !== null ? `hlava nejde přečíst, HTTP ${headErr}` : `HTTP ${[...new Set(codes)].join(', ')}`;
  const list = unwritten.length ? `\nNezapsáno: ${unwritten.map(short).join(', ')}` : '';
  return { reply: `⚠️ Veto #${n} NEZAPSÁNO (${why}) → vypněte vlak (vlak-off) a předejte to správci Dispečera${list}`, written, unwritten };
}

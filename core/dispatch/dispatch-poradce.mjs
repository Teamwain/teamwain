// core/dispatch/dispatch-poradce.mjs — T14n (#357): the Dispatcher starts the role `poradce` (advisor) for an issue labelled `teamwain:poradce` that holds a result block.
// The role rides the Routine of the Zadavatel (druh `zadavatel`: one Routine, the payload is the issue number, the prompt branches on the label), so no new secret, model rule or ledger kind.
// PURE functions over the snapshot (`snap.advisors`, loaded by master-files.loadAdvisorIssues). Only the author, the label, the hidden marks and a hash decide; the TEXT is data and never goes into a key.
import { createHash } from 'node:crypto';
import { advisorState } from '#core/profiles/poradce.mjs';
import { ZADAVATEL_DRUH, zadavatelEnabled } from './dispatch-zadavatel.mjs';
import { actorsOf } from './work-shared.mjs';

/** 16 hex of SHA-256 of the block text: a new key only when the advisor's text changes (the ledger blocks the same key while it runs / after success). */
export const blockFingerprint = (text) => createHash('sha256').update(String(text ?? '')).digest('hex').slice(0, 16);

/**
 * Candidates `poradce` (one per issue, the oldest first). `advisorState` decides (label, open, not a PR, author in `trust.actors`, marks only from trusted authors, a block present):
 * only `run` starts. An issue of a stranger, a closed one, one without a block, a waiting one and a done one never start. Key = `zadavatel:<N>:poradce-<fingerprint of the block text>`.
 * @returns {{ candidates: object[], notes: object[] }}
 */
export function poradceCandidates(snap, ctx = {}) {
  const none = { candidates: [], notes: [] };
  if (ctx.cfg && !zadavatelEnabled(ctx.cfg)) return none; // the role has no Routine of its own: no Zadavatel Routine = no advisor run
  const notes = snap.advisorsError ? [{ kind: 'poradce-necitelny', target: 0, text: `issue poradce nejdou přečíst (${String(snap.advisorsError).slice(0, 40)})` }] : [];
  const actors = actorsOf(ctx);
  const out = [];
  for (const i of [...(snap.advisors ?? [])].sort((a, b) => a.number - b.number)) {
    const s = advisorState(i, i.comments ?? [], actors);
    if (s.state !== 'run') continue;
    out.push({ druh: ZADAVATEL_DRUH, target: i.number, keyPart: `poradce-${blockFingerprint(s.text)}`, priority: 2 });
  }
  return { candidates: out, notes };
}

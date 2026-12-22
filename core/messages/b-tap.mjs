// Ported from <upstream> scripts/release/lib/b-approval.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — part: `tapMessage` (text after a tap).
// Text only (pure function); sending is the `notify` adapter's job. The wording is channel-neutral.
import { clip } from './pr-ref.mjs';
import { msg } from './lang.mjs';

/** Message after a tap: ✅ is quiet, every dropped PR is a 🟡 line with one action. */
export function tapMessage({ action, done, dropped, labeled = [], lang }) {
  const tr = msg(lang);
  const list = done.map((n) => `#${n}`).join(', ');
  const lines = [];
  if (done.length) lines.push(tr(action === 'approve' ? 'messages.tap.approved' : 'messages.tap.rejected', { count: done.length, list }));
  if (labeled.length) lines.push(tr('messages.tap.labeled', { list: labeled.map((n) => `#${n}`).join(', ') }));
  for (const d of dropped) lines.push(tr('messages.tap.dropped', { n: Number(d.n), reason: clip(d.reason, 60) }));
  if (!lines.length) lines.push(tr('messages.tap.unused'));
  return lines.join('\n');
}

// The notify channel of the Dispatcher (T2l4, new in the port): the one shape the watches, the bot step and the signing step call - the core does not know what is behind it.
//   channel = { ok: true, send(text, { silent, alert, attention }) → Promise<{ sent, ref?, error?, reason? }>, poll?({ offset }) → Promise<{ ok, items, ignored, nextOffset, error? }>, redact(text) → string }
// Built from a notify ADAPTER (core/adapters/contract.mjs): `send({ level, text, silent })` and the optional `poll({ offset })`. `alert` (the kind of the alert, e.g. for a ring policy)
// raises the level to `warn` and decides the `attention` of the message (core/messages/attention.mjs); delivering it differently is the adapter's business. A missing adapter = `{ ok: false }` (the callers skip sending, fail quiet).
import { redactSecrets } from '#core/redact/index.mjs';
import { attentionOf } from '#core/messages/attention.mjs';

// an adapter without its own `redact` still gets the shared one (T24e, #569): the channel never hands a raw error text on
const ident = (s) => redactSecrets(s);

export function notifyChannel(adapter, ctx = {}) {
  if (!adapter || typeof adapter.send !== 'function') return { ok: false, send: async () => ({ sent: false, error: 'no notify adapter' }), redact: ident };
  return {
    ok: true,
    send: (text, { silent, alert = null, attention } = {}) => adapter.send({ level: alert ? 'warn' : 'info', text, attention: attentionOf({ text, alert, attention }), ...(silent === undefined ? {} : { silent }) }, ctx),
    ...(typeof adapter.poll === 'function' ? { poll: (opts) => adapter.poll(opts, ctx) } : {}),
    redact: typeof adapter.redact === 'function' ? adapter.redact : ident,
  };
}

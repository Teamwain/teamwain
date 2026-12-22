// T5e: `teamwain build start|status` — the manual use of the build adapter. only the prepared API.
// NOT-WIRED(#488): the build is not started by the captain / the window yet (a separate decision of the owner).
// Pure of I/O except through the adapter: `adapter` = a verified build adapter. Exit: start 0 = started, 1 = not started (off / error), 2 = bad input;
// status 0 = queued | building | finished, 1 = failed | canceled, 2 = bad input, 3 = unknown (the state could not be read).
const STATE_EXIT = { queued: 0, building: 0, finished: 0, failed: 1, canceled: 1 };

/** @returns {Promise<{ code: number, lines: string[] }>} every line passes through `adapter.redact` */
export async function runBuild({ action, adapter, ctx, ref, workflow, labels, id, json = false }) {
  const safe = (s) => adapter.redact(String(s ?? ''));
  const out = (code, result, text) => ({ code, lines: json ? [safe(JSON.stringify(result))] : text.map(safe) });
  if (action === 'start') {
    if (typeof ref !== 'string' || !ref) return { code: 2, lines: ['start needs --ref <branch | refs/tags/<tag>>'] };
    const r = await adapter.start({ ref, ...(workflow ? { workflow } : {}), labels: labels ?? [] }, ctx);
    const text = [`build start: ${r.started ? 'started' : 'not started'} (${r.outcome})${r.id ? `, id ${r.id}` : ''}`];
    if (r.error) text.push(`  ${r.error}`);
    return out(r.started ? 0 : 1, r, text);
  }
  if (action === 'status') {
    if (typeof id !== 'string' || !id) return { code: 2, lines: ['status needs --id <build id>'] };
    const r = await adapter.status({ id }, ctx);
    const text = [`build status: ${r.state}${r.reason ? ` (${r.reason})` : ''}${r.url ? ` ${r.url}` : ''}`];
    if (r.failedStep?.name) text.push(`  failed step: ${r.failedStep.name}${r.failedStep.status ? ` (${r.failedStep.status})` : ''}`);
    if (r.error) text.push(`  ${r.error}`);
    return out(STATE_EXIT[r.state] ?? 3, r, text);
  }
  return { code: 2, lines: ['usage: teamwain build start|status'] };
}

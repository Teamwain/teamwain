// What the core may ask Cloudflare about the databases of the company (T103c, #1203): a copy, and the way back in time. The key (`CF_DATA`) is a secret of the core only; neither the administration nor an app has it.
const API = 'https://api.cloudflare.com/client/v4', LIMIT_MS = 30_000;
export const D1_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const fail = (why) => { throw Object.assign(new Error(why), { name: 'CloudflareApi', why }); };

async function call(ctx, id, path, init = {}) {
  const { CF_ACCOUNT: account, CF_DATA: key } = ctx.env;
  if (!account || !key) fail('setup');
  if (!D1_ID.test(id)) fail('id');
  // `unsure` = no answer, one that is not from the database, or a fault of the server (500 and above, whatever it says): it may have been done all the same
  const res = await ctx.fetch(`${API}/accounts/${account}/d1/database/${id}${path}`, { ...init, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(LIMIT_MS) }).catch(() => fail('unsure'));
  const said = await res.json().catch(() => null);
  if (!res.ok || !said?.success) { console.log(JSON.stringify({ event: 'd1-refused', status: res.status, codes: (said?.errors ?? []).map((e) => e.code).slice(0, 3) })); fail(res.status === 401 || res.status === 403 ? 'key' : res.status < 500 && (said?.success === false || res.status >= 400) ? 'away' : 'unsure'); }
  return said.result;
}
/** Starts an export, or asks how far it is. @returns {Promise<{ mark: string, url?: string, failed?: boolean }>} `url` = the finished file, for an hour */
export async function exportStep(ctx, id, mark) {
  const r = await call(ctx, id, '/export', { method: 'POST', body: JSON.stringify({ output_format: 'polling', ...(mark && { current_bookmark: mark }) }) });
  return { mark: r.at_bookmark ?? mark, ...(r.status === 'complete' && r.result?.signed_url && { url: r.result.signed_url }), ...(r.status === 'error' && { failed: true }) };
}
/** Puts the database back to `to` = a time or a mark. @returns {Promise<string|null>} the mark of the state just before, for the way back; null = it is done, only the mark did not come */
export async function goBack(ctx, id, to) {
  const r = await call(ctx, id, `/time_travel/restore?${new URLSearchParams(/^\d{4}-/.test(to) ? { timestamp: to } : { bookmark: to })}`, { method: 'POST' });
  return typeof r?.previous_bookmark === 'string' ? r.previous_bookmark : null;
}

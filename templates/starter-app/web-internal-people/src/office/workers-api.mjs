// What the core may ask Cloudflare about the programs of the company (T103b, #1203): when each one was put out, and the previous version back. The key (`CF_APPS`) is a secret of the core only.
const LIMIT_MS = 10_000, OURS = 'Teamwain: the new version did not work';
async function ask(ctx, path, body) {
  const { CF_ACCOUNT: account, CF_APPS: key } = ctx.env;
  const res = await ctx.fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts${path}`, { method: body ? 'POST' : 'GET', redirect: 'manual', headers: { Authorization: `Bearer ${key}`, ...(body && { 'Content-Type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }), signal: AbortSignal.timeout(LIMIT_MS) });
  if (!res.ok) { await res.body?.cancel(); throw new Error('workers'); }
  return (await res.json()).result;
}

/** When each program was last put out. Without the key nothing is known and only the timer works. @returns {Promise<Map<string, string>>} */
export async function deploys(ctx) {
  if (!ctx.env.CF_ACCOUNT || !ctx.env.CF_APPS) return new Map();
  return new Map((await ask(ctx, '')).map((s) => [s.id, s.modified_on]));
}

/** People get the version from before the last one. Only one step back and never twice for the same change: when that one fails too, a person has to look. @returns {Promise<{ from: string, to: string }|false>} the numbers of the version that failed and of the one people have now */
export async function putBack(ctx, name) {
  if (!ctx.env.CF_ACCOUNT || !ctx.env.CF_APPS || !/^[a-z0-9_][a-z0-9_-]{0,62}$/.test(name)) return false;
  try {
    const [last, before] = (await ask(ctx, `/${name}/deployments`)).deployments.toSorted((a, b) => (a.created_on < b.created_on ? 1 : -1));
    if (!before || last.annotations?.['workers/message'] === OURS || before.versions.length !== 1 || before.versions[0].version_id === last.versions[0]?.version_id) return false;
    await ask(ctx, `/${name}/deployments`, { strategy: 'percentage', versions: [{ version_id: before.versions[0].version_id, percentage: 100 }], annotations: { 'workers/message': OURS } });
    return { from: last.versions[0]?.version_id ?? '', to: before.versions[0].version_id };
  } catch { return false; } // then it is an outage as any other, and the administrator hears about it
}

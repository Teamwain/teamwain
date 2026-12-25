// Ported from <upstream> scripts/release/lib/gh.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) — part: `putMerge` only.
// The rest of the upstream client (no blind retry of non-idempotent requests, POUCENI(#1968)) is in core/github/gh.mjs.
// POUCENI(#1968): after a lost response (5xx / network / 405) a merge is confirmed by a GET: `merged === true` on the gated head = success.

/**
 * PUT /pulls/N/merge bez slepého opakování. Po 5xx / síti / 405 se ztracená odpověď ověří GETem: `merged === true` na hlavě `gatedSha` = úspěch
 * ({ status: 200, data: { sha } }); jinak vrátí původní odpověď (nebo ji složí z chyby sítě). Jiná hlava než ta, kterou prošla brána, úspěch není.
 */
export async function putMerge(gh, n, gatedSha, body) {
  let r;
  try { r = await gh.raw('PUT', `/pulls/${n}/merge`, body); } catch (err) { r = { status: 0, data: { message: String(err?.message ?? err).slice(0, 120) } }; }
  if (r.status === 200 || (r.status > 0 && r.status < 500 && r.status !== 405)) return r;
  try {
    const p = await gh.call('GET', `/pulls/${n}`);
    if (p?.merged === true && p.head?.sha === gatedSha && p.merge_commit_sha) { console.log(`#${n}: sloučení potvrzeno GET (HTTP ${r.status})`); return { status: 200, ok: true, data: { sha: p.merge_commit_sha, merged: true } }; }
  } catch { /* ověření selhalo = původní chyba */ }
  return r;
}

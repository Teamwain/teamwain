// Ported from <upstream> scripts/deploy/lib/smoke-revisions.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// Verdict of the smoke "was it really deployed?" - a PURE function. ACTIVE alone proves nothing: a function whose deploy failed keeps
// running in its old state. Success means two things at once: the deploy step exited 0 AND the function has a different (new) latest
// revision than before the deploy, with 100 % of traffic on it.

/**
 * @param names     functions checked in this step
 * @param before    `{ name: { revision, percent } }` taken BEFORE the deploy; a missing name means the function did not exist
 * @param after     `Map` or object `name -> { revision, percent }` read from production AFTER the deploy
 * @param deployRc  exit code of the deploy (a number); null/undefined = nobody recorded it (-> failure, we do not know if it passed)
 * @returns `{ results: [{ name, ok, reason }], okNames, notDeployed }`
 */
export function revisionVerdict({ names, before = {}, after, deployRc }) {
  const get = (name) => (after instanceof Map ? after.get(name) : after?.[name]);
  const rcKnown = Number.isInteger(deployRc);
  const results = names.map((name) => {
    const now = get(name);
    const prev = before?.[name];
    const fresh = Boolean(now?.revision) && now.revision !== prev?.revision;
    if (!rcKnown) return { name, ok: false, reason: 'the deploy exit code is not recorded (mark-rc missing after the deploy) - cannot tell whether the deploy passed' };
    if (deployRc !== 0) return { name, ok: false, reason: `deploy exited with rc=${deployRc}${fresh ? ` (revision ${now.revision} is new - the function may have been deployed; verify by hand)` : ' and the revision did not change'}` };
    if (!now?.revision) return { name, ok: false, reason: 'no revision in production (the function does not exist, or it is gen1)' };
    if (!fresh) return { name, ok: false, reason: `the revision did not change (${now.revision}) - the deploy did not deploy the function (the CLI may have skipped it as unchanged)` };
    if (now.percent !== 100) return { name, ok: false, reason: `the new revision ${now.revision} has only ${now.percent} % of traffic` };
    return { name, ok: true, reason: `revision ${prev?.revision ?? '(new function)'} -> ${now.revision}, 100 % of traffic` };
  });
  return { results, okNames: results.filter((r) => r.ok).map((r) => r.name), notDeployed: results.filter((r) => !r.ok).map((r) => r.name) };
}

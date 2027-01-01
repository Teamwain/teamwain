// Ported from <upstream> scripts/release/lib/wave.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — part: the open marker of a big deploy wave (VELKA-VLNA-1),
// which the captain plan reads (`findWave`). The wave text lines are T2c3a, the marker writer and `waveActions` T2c3b (below).
export const WAVE_LABEL = 'velka-vlna';

/** Open issue (no PR) carrying the wave label. */
export const waveIssues = (issues = []) => issues.filter((i) => !i.pull_request && (i.labels ?? []).some((l) => (typeof l === 'string' ? l : l.name) === WAVE_LABEL));

/** Oldest open wave marker, or null = no remainder, the captain merges [shared] as before. */
export async function findWave(gh) {
  const open = await gh.paginate(`/issues?state=open&labels=${encodeURIComponent(WAVE_LABEL)}`);
  return waveIssues(open).sort((a, b) => a.number - b.number)[0] ?? null;
}

// ── Wave text (T2c3a, the deploy window): the line the window plan prints for the notification (`parseWaveLine` / `waveActions` follow below). ──
// Ported from <upstream> scripts/release/lib/wave.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md).
const stepsWord = (n) => `${n} ${n === 1 ? 'krok' : n >= 2 && n <= 4 ? 'kroky' : 'kroků'}`;

/** Line for the notification: `🟡 Velká vlna: nasazeno X z Y, zbytek Z kroků v dalším okně (nic nedělejte)`. Empty when there is no remainder. */
export function waveLine({ done, total }) {
  const rest = total - done;
  if (!(done >= 0) || !(rest > 0)) return '';
  return `🟡 Velká vlna: nasazeno ${done} z ${total}, zbytek ${stepsWord(rest)} v dalším okně (nic nedělejte)`;
}

// ── Wave marker writer and summary lines (T2c3b, the `after` step). Ported from the same upstream file (lib/wave.mjs). ──
// POUCENI(#650): the marker is OPENED by every real window with a remainder, even a failed one; it is CLOSED only by a green window without a remainder.
export const WAVE_TITLE = 'release: velká vlna — zbytek nasazení čeká na další okno';

// T232 (#1504): both wordings: the line of 0.8.0 (`nic nedělej`) and the formal one; another job reads it, and without a match the brake of the big wave is not set.
const WAVE_RE = /^🟡 Velká vlna: nasazeno (\d+) z (\d+), zbytek (\d+) krok(?:y|ů)? v dalším okně \(nic nedělej(?:te)?\)$/u;

/** Numbers from a `waveLine` line, otherwise null (another window warning is not a wave). */
export function parseWaveLine(text) {
  const m = WAVE_RE.exec(String(text ?? '').trim());
  if (!m) return null;
  const [done, total, rest] = m.slice(1).map(Number);
  return rest > 0 && done + rest === total ? { done, total, rest } : null;
}

/** Action lines of the window summary: the wave line only for a real green window, a marker write error always. Another plan warning stays in the run summary. */
export function waveActions({ warning = '', dryRun = false, conclusion = '', markerError = '' } = {}) {
  const out = [];
  const wave = parseWaveLine(warning);
  if (wave && !dryRun && conclusion === 'success') out.push(waveLine(wave));
  if (markerError) out.push('🟡 Značku velké vlny se nepodařilo zapsat — kapitán může slít další [shared] → napište to své AI');
  return out;
}

async function ensureWaveLabel(gh) {
  try {
    await gh.call('GET', `/labels/${WAVE_LABEL}`);
  } catch (e) {
    if (e.status !== 404) throw e;
    await gh.call('POST', '/labels', { name: WAVE_LABEL, color: 'FBCA04', description: 'Velká vlna nasazení čeká na další okno — kapitán nesloučí další [shared] PR' });
  }
}

/** The remainder of the wave is non-zero: creates the marker or comments on the open one. @returns issue number */
export async function openWave(gh, { done, total, runUrl = '', docs = 'docs/release-train.md' }) {
  await ensureWaveLabel(gh);
  const body = `${waveLine({ done, total })}\n${runUrl ? `Běh: ${runUrl}\n` : ''}\nDokud tohle issue visí, kapitán nesloučí další PR se sdíleným modulem ([shared]). Zavře ho okno, které zbytek dodělá.`;
  const open = await findWave(gh);
  if (open) { await gh.call('POST', `/issues/${open.number}/comments`, { body }); return open.number; }
  const issue = await gh.call('POST', '/issues', { title: WAVE_TITLE, body: `${body}\n\n---\n_Automatická značka release trainu (${docs} § 3.6)._`, labels: [WAVE_LABEL] });
  return issue.number;
}

/** The wave is done (the window has no remainder): closes the marker. @returns number of the closed issue, or null when there was none */
export async function closeWave(gh, { runUrl = '' } = {}) {
  const open = await findWave(gh);
  if (!open) return null;
  await gh.call('POST', `/issues/${open.number}/comments`, { body: `✅ Velká vlna doběhla — okno už nemá zbytek.${runUrl ? ` Běh: ${runUrl}` : ''}` });
  await gh.call('PATCH', `/issues/${open.number}`, { state: 'closed', state_reason: 'completed' });
  return open.number;
}

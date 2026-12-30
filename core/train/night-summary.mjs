// Ported from <upstream> scripts/release/night-summary.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — NOC-1: the morning summary of the night shift (library part; the CLI is cli/night-summary.mjs).
// A night issue = an issue that got the label `prompt:bezi` since the night start (limits.night.start) yesterday. Each is "with a PR" (a PR with `Refs #N` created after the reservation),
// "without a PR" (nothing came out; `prompt:bezi` is released when older than limits.stuckAfterHours) or "still running". Uses the queue (core/queue) only through its functions.
// One message by TG-1 (verdict on top, one action per line, at most one link); nothing happened → no message (only the run summary). Never merges or deploys; labels change only on night work
// the night reserved itself. Port: the notification channel is the injected `send` (notify adapter), the minutes budget comes from the argument (`budgetUsd`), not from a local file.
import { prRef } from '#core/messages/pr-ref.mjs';
import { nightStart, releasedLabels } from '#core/queue/night-claim.mjs';
import { minutesLine } from '#core/train/actions-minutes.mjs';
import { minutesInZone, toMin } from '#core/queue/prompt-issue.mjs';

const names = (item) => (item.labels ?? []).map((l) => (typeof l === 'string' ? l : l.name));

/** Pošle se souhrn teď? Jen v Praze v rozmezí nightShift.summary.at … at+toleranceMin (dva crony kvůli letnímu času, ten mimo okno skončí). */
export function inSummaryWindow(now, config) {
  const t = minutesInZone(now, config.timezone);
  const { at, toleranceMin } = config.nightShift.summary;
  return t !== null && t >= toMin(at) && t < toMin(at) + toleranceMin;
}

/**
 * Noční issue → { withPr, freed, running } podle PR a stáří rezervace. `items` = [{ number, labels, claimedAt: Date, pr: { number, title } | null }].
 * Bez PR a starší než stuckAfterHours = uvolněno (`freed`), mladší = ještě běží (`running`, štítek zůstává).
 */
export function classifyNight(items, now, config) {
  const out = { withPr: [], freed: [], running: [] };
  for (const it of items) {
    const ageH = (now.getTime() - it.claimedAt.getTime()) / 3600000;
    if (it.pr) out.withPr.push(it);
    else if (names(it).includes(config.labels.state.bezi) && ageH < config.limits.stuckAfterHours) out.running.push(it);
    else out.freed.push(it);
  }
  return out;
}

const plural = (n, one, few, many) => `${n} ${n === 1 ? one : n >= 2 && n <= 4 ? few : many}`;

/** Zpráva TG-1 → { text, detail }. text '' = nic neposílat (noc nic nespustila). Odkazy na PR jen jako `#N KÓD` (prRef), jeden odkaz na běh naposled. */
export function nightParts({ withPr, freed, running }, { runUrl = '', dryRun = false } = {}) {
  const total = withPr.length + freed.length + running.length;
  const list = (xs, f) => xs.map(f).join(', ');
  const issueRef = (it) => `#${it.number}`;
  const lines = [];
  if (total > 0) {
    const head = `🌙 Noc: ${plural(total, 'úkol', 'úkoly', 'úkolů')}`;
    if (withPr.length === 0 && freed.length > 0 && running.length === 0) lines.push(`🔴 ${head} → žádný PR (uvolněno: ${list(freed, issueRef)}) → napište své AI, ať zjistí proč`);
    else {
      lines.push(`✅ ${head} → ${withPr.length} PR čeká na kontrolu${withPr.length ? ` (${list(withPr, (it) => prRef(it.pr.number, it.pr.title))})` : ''}`);
      if (freed.length) lines.push(`🟡 bez PR — uvolněno: ${list(freed, issueRef)} → napište své AI, ať zjistí proč`);
      if (running.length) lines.push(`🟡 ještě běží: ${list(running, issueRef)} → nic nedělejte, souhrn doplní další noc`);
    }
  }
  const text = lines.length ? [...(dryRun ? ['[DRY-RUN] štítky se nezměnily, nic se neposílá'] : []), ...lines, ...(runUrl ? [runUrl] : [])].join('\n') : '';
  const row = (it) => `  #${it.number} (rezervováno ${it.claimedAt.toISOString()})${it.pr ? ` → PR #${it.pr.number}` : ''}`;
  const detail = [`Noční souhrn: ${total} issue — s PR ${withPr.length}, bez PR ${freed.length}, ještě běží ${running.length}`,
    ...(withPr.length ? ['S PR:', ...withPr.map(row)] : []), ...(freed.length ? ['Bez PR (uvolněno):', ...freed.map(row)] : []), ...(running.length ? ['Ještě běží:', ...running.map(row)] : [])].join('\n');
  return { text, detail };
}

/**
 * Noční issue z GitHubu → { items, unmanaged }. Noční je jen issue s komentářem `## NOC rezervace` od OWNER (`nightShift.reservationHeading`) a štítkem prompt:bezi:
 * rozhoduje se podle události `labeled prompt:bezi` (od `since`) nebo podle uvíznutého štítku (starší než stuckAfterHours, i z dřívějších nocí) a PR s `Refs #N`
 * od OWNER z tohoto repa, vzniklého po rezervaci. Uvíznuté `prompt:bezi` BEZ rezervačního komentáře (denní práce) nebo bez události v timeline se nikdy nemění —
 * jen se vrátí v `unmanaged` pro výpis v souhrnu běhu (fail safe).
 */
export async function collectNight(client, config, since, now = new Date()) {
  const enc = encodeURIComponent;
  const bezi = config.labels.state.bezi;
  const owners = config.nightShift.authorAssociations;
  const reservation = `${config.nightShift.reservationHeading} `;
  const stuckMs = config.limits.stuckAfterHours * 3600000;
  const pulls = (await client.call('GET', '/pulls?state=all&sort=created&direction=desc&per_page=100'))
    .filter((p) => owners.includes(p.author_association) && p.head?.repo?.full_name === client.repo);
  const recent = (await client.paginate(`/issues?state=all&labels=${enc(config.labels.prompt)}&since=${since.toISOString()}`)).filter((i) => !i.pull_request);
  const stuck = (await client.paginate(`/issues?state=open&labels=${enc(bezi)}`)).filter((i) => !i.pull_request && !recent.some((r) => r.number === i.number));
  const items = [];
  const unmanaged = [];
  for (const issue of [...recent, ...stuck]) {
    const hasBezi = names(issue).includes(bezi);
    const events = await client.paginate(`/issues/${issue.number}/timeline`);
    const times = events.filter((e) => e.event === 'labeled' && e.label?.name === bezi).map((e) => Date.parse(e.created_at)).filter(Number.isFinite);
    const inNight = times.filter((t) => t >= since.getTime());
    if (!hasBezi && inNight.length === 0) continue; // ani rezervace v noci, ani uvíznutý štítek
    if (times.length === 0) { unmanaged.push({ number: issue.number, why: `bez události ${bezi} v timeline` }); continue; }
    const claimedAt = new Date(Math.max(...(inNight.length ? inNight : times)));
    if (inNight.length === 0 && now.getTime() - claimedAt.getTime() < stuckMs) continue; // mladší než stuckAfterHours = nic neuvízlo
    const comments = await client.paginate(`/issues/${issue.number}/comments`);
    // Rezervace platí jen k poslední události prompt:bezi (komentář vznikl hned po štítku, 10 min tolerance); stará rezervace z dřívější noci nedělá z denní práce noční.
    const reservedAfter = claimedAt.getTime() - 10 * 60000;
    if (!comments.some((c) => owners.includes(c.author_association) && String(c.body ?? '').startsWith(reservation) && Date.parse(c.created_at) >= reservedAfter)) {
      if (now.getTime() - claimedAt.getTime() >= stuckMs) unmanaged.push({ number: issue.number, why: `denní, běží > ${config.limits.stuckAfterHours} h (bez komentáře ${config.nightShift.reservationHeading})` });
      continue;
    }
    const ref = new RegExp(`\\bRefs\\s+#${issue.number}(?!\\d)`, 'i');
    const pr = pulls.find((p) => ref.test(p.body ?? '') && new Date(p.created_at) >= claimedAt);
    items.push({ number: issue.number, labels: names(issue), claimedAt, pr: pr ? { number: pr.number, title: pr.title } : null });
  }
  return { items, unmanaged };
}

/** Souhrn noci: uvolní prompt:bezi (jen ostře), pošle zprávu. Vrací { parts, released }. */
export async function run({ client, config, now = new Date(), dryRun = false, runUrl = '', send, minutes = null, budgetUsd } = {}) {
  const { items, unmanaged } = await collectNight(client, config, nightStart(now, config), now);
  const groups = classifyNight(items, now, config);
  const released = [];
  for (const it of [...groups.withPr, ...groups.freed]) {
    const { remove, add } = releasedLabels(it.labels, { withPr: Boolean(it.pr) }, config);
    if (remove.length === 0 && add.length === 0) continue;
    released.push({ number: it.number, remove, add });
    if (dryRun) continue;
    for (const l of remove) await client.call('DELETE', `/issues/${it.number}/labels/${encodeURIComponent(l)}`);
    if (add.length > 0) await client.call('POST', `/issues/${it.number}/labels`, { labels: add });
  }
  const parts = nightParts(groups, { runUrl, dryRun });
  const manual = unmanaged.length ? `\nBez zásahu (štítky se nemění): ${unmanaged.map((u) => `#${u.number} — ${u.why}`).join('; ')}` : '';
  const changed = released.length ? `\n${dryRun ? 'Změnilo by se' : 'Změněno'} štítků: ${released.map((r) => `#${r.number} ${[...r.remove.map((l) => `− ${l}`), ...r.add.map((l) => `+ ${l}`)].join(' ')}`).join('; ')}` : '';
  // AKCE-MINUTY-1 (#1143): řádek o placených minutách (výhled vs. rozpočet); chyba odhadu souhrn nikdy neshodí. Jen pro úplný souhrn (i bez noční práce).
  let line = '';
  if (minutes) { try { line = minutesLine(await minutes(client, now), budgetUsd); } catch (err) { console.log(`Odhad minut selhal: ${err.message}`); } }
  const detail = `${parts.detail}${manual}${changed}${line ? `\n${line}` : ''}`;
  // Dry run sends nothing (the notify adapter only logs).
  // Řádek s minutami je i v textu (zpráva existuje i bez noční práce, jen když je co hlásit: ⚠️ nebo noční text).
  const text = parts.text ? `${parts.text}${line ? `\n${line}` : ''}` : (line.startsWith('⚠️') ? line : '');
  await send(dryRun ? '' : text, { detail: dryRun ? `${text}\n${detail}` : detail });
  return { parts, released };
}

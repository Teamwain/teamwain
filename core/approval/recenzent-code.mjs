// Ported from <upstream> scripts/ops/lib/recenzent-code.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// scripts/ops/lib/recenzent-code.mjs — VETO-B2-2 (#1007): jednorázový kód Recenzenta B, párování verdiktu, lhůta veta a zpráva pro notify adapter.
// ČISTÉ funkce (náhoda a čas se vkládají). Kód jde jen do payloadu Routine; na serveru zůstává JEN otisk sha256 (`codeHash`).
// 🔴 FAIL CLOSED: cokoli nečekaného ve verdiktu = selhání s důvodem z pevného výčtu FAIL (žádný text z PR nejde ven).

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { DEFAULT_TIME_ZONE, hourlySlots, pragueNow } from '#core/train/window.mjs';
import { accepts, startsWithMark } from '#core/protocol/tokens.mjs';
import { translator, isLanguage, LEGACY_LANGUAGE } from '#core/i18n/index.mjs';

/**
 * Port generalisation: is `login` one of `trust.actors`? Empty / missing / non-array list = nobody (fail closed); exact, case-sensitive match.
 */
export const isActor = (login, actors) => typeof login === 'string' && login !== '' && Array.isArray(actors) && actors.includes(login);

/** Pevný výčet důvodů selhání (popis statusu `Recenzent B ✗ <id>` a řádky výstupu). Nic jiného se nevypisuje. */
export const FAIL = Object.freeze({
  'kod-vice-komentaru': 'kód ve více komentářích',
  autor: 'verdikt nenapsal očekávaný autor',
  aplikace: 'verdikt nenapsala očekávaná aplikace',
  'cas-komentare': 'verdikt mimo lhůtu kódu',
  editovano: 'verdikt byl editován',
  'tvar-verdiktu': 'komentář s kódem není verdikt OK',
  'sha-verdiktu': 'verdikt nebo značka nese jinou SHA',
  vyprselo: 'kód vypršel bez verdiktu',
  'pr-stav': 'PR není otevřený / z repa / do výchozí větve',
  hlava: 'hlava PR se změnila',
  stitek: 'PR má ship-blocked / needs-human',
  'cteni-github': 'soubory nebo komentáře nejde přečíst',
  velikost: 'víc souborů nebo delší patch než limit',
  'veto-paths': 'vetoEligibility(final) zamítlo veto',
  'failure-hlavy': 'hlava už nese failure Recenzenta B',
  neodeslano: 'zprávu vlastníkovi nejde odeslat',
  zapis: 'podpis nejde zapsat',
  chyba: 'neočekávaná chyba',
});
export const failDescription = (id) => `Recenzent B ✗ ${Object.hasOwn(FAIL, id) ? id : 'chyba'}`;

const SHA_RE = /^[0-9a-f]{40}$/;
const MARKER_RE = /<!-- recenzent-b-kod:([0-9a-f]{40}):([0-9a-f]{32}) -->/g;
// The verdict heading `## RECENZE — schváleno (B…` in every language (cs + en of the registry): the reader accepts both.
const VERDICT_HEADS = accepts('review.approved').map((h) => `${h} (B`);
const sha256 = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
const short = (sha) => String(sha).slice(0, 7);
const pad = (n) => String(n).padStart(2, '0');

/** Nový kód pro PR + přesnou SHA. Vrací `code` (jen do payloadu Routine) a `record` (do stavu serveru — bez kódu). */
export function issueCode({ pr, sha, now, ttlMin, rand = randomBytes }) {
  if (!Number.isSafeInteger(pr) || pr <= 0) throw new Error('neplatné číslo PR');
  if (typeof sha !== 'string' || !SHA_RE.test(sha)) throw new Error('neplatná SHA');
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) throw new Error('neplatný čas');
  if (!Number.isInteger(ttlMin) || ttlMin <= 0) throw new Error('neplatná lhůta');
  const buf = rand(16);
  if (!Buffer.isBuffer(buf) || buf.length !== 16) throw new Error('náhoda nemá 16 bajtů');
  const code = buf.toString('hex');
  const record = { pr, sha, codeHash: sha256(code), issuedAt: now.toISOString(), expiresAt: new Date(now.getTime() + ttlMin * 60_000).toISOString(), state: 'issued' };
  return { code, record };
}

/** Značka, kterou Recenzent B vloží do verdiktu. */
export const codeMarker = (sha, code) => `<!-- recenzent-b-kod:${sha}:${code} -->`;

const hashEq = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === 64 && b.length === 64 && timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));

/**
 * Najde verdikt ke kódu v komentářích PR (celý výpis). Kód se pozná jen přes otisk (porovnání v konstantním čase).
 * Žádný komentář s kódem = `{ ok: false, wait: true }`. Právě jeden, jinak selhání; ten musí být od `owner`, vzniklý v lhůtě kódu,
 * needitovaný, začínat `## RECENZE — schváleno (B`, nést `<!-- recenzent:<sha> -->` a značku s `record.sha`.
 * Port: autor = jeden z `actors` (trust.actors; prázdné = nikdo); `owner` (jeden login) zůstává jako 1:1 zkratka, když `actors` chybí.
 * S volbou `app` musí komentář nést `performed_via_github_app.slug === app` (napsala ho Claude session, ne PAT).
 * @returns {{ ok: boolean, wait?: boolean, comment?: object, reason: string }}
 */
export function matchVerdict(comments, record, { owner, actors, now, app } = {}) {
  if (!Array.isArray(comments)) return { ok: false, reason: 'cteni-github' };
  const hits = [];
  for (const c of comments) {
    const body = typeof c?.body === 'string' ? c.body : '';
    const markers = [...body.matchAll(MARKER_RE)].filter((m) => hashEq(sha256(m[2]), record?.codeHash));
    if (markers.length > 0) hits.push({ c, body, markers });
  }
  if (hits.length === 0) return { ok: false, wait: true, reason: 'ceka' };
  if (hits.length > 1) return { ok: false, reason: 'kod-vice-komentaru' };
  const { c, body, markers } = hits[0];
  const allowed = Array.isArray(actors) ? actors : (typeof owner === 'string' && owner !== '' ? [owner] : []);
  if (!isActor(c.user?.login, allowed)) return { ok: false, reason: 'autor' };
  // POUCENI(#1271): PAT Dispečera smí psát komentáře jako vlastník (trust.actors) — démon podpisu proto chce verdikt z aplikace
  // `claude` (`performed_via_github_app.slug`); komentář přes PAT ho nemá. Test: recenzent-signer.test.mjs „aplikace“.
  if (app !== undefined && (typeof app !== 'string' || app === '' || c.performed_via_github_app?.slug !== app)) return { ok: false, reason: 'aplikace' };
  const created = Date.parse(c.created_at);
  const nowMs = now instanceof Date ? now.getTime() : NaN;
  if (!(created > Date.parse(record.issuedAt) && created < Date.parse(record.expiresAt)) || !(created <= nowMs + 300_000)) return { ok: false, reason: 'cas-komentare' };
  if (c.updated_at !== c.created_at) return { ok: false, reason: 'editovano' };
  if (!startsWithMark(body, VERDICT_HEADS)) return { ok: false, reason: 'tvar-verdiktu' };
  if (!body.includes(`<!-- recenzent:${record.sha} -->`) || markers.some((m) => m[1] !== record.sha)) return { ok: false, reason: 'sha-verdiktu' };
  return { ok: true, comment: c, reason: 'ok' };
}

/** Smí se vydat další kód? < maxReviewsPerPr na PR (celkem ve stavu) a < maxPerDay za 24 h. Jinak PR jde cestou `chat-ok` + klepnutí. */
export function codeAllowed(state, { pr, now, cfg } = {}) {
  const rc = cfg?.riskB?.recenzent;
  const perPr = rc?.maxReviewsPerPr;
  const perDay = rc?.maxPerDay;
  if (!Number.isInteger(perPr) || perPr <= 0 || !Number.isInteger(perDay) || perDay <= 0) return { ok: false, reason: 'neplatné limity riskB.recenzent' };
  if (!(now instanceof Date) || !Array.isArray(state?.records)) return { ok: false, reason: 'neplatný stav' };
  const recs = state.records;
  if (recs.filter((r) => r?.pr === pr).length >= perPr) return { ok: false, reason: `PR už má ${perPr} kódů` };
  const day = recs.filter((r) => now.getTime() - Date.parse(r?.issuedAt) < 86_400_000).length;
  if (day >= perDay) return { ok: false, reason: `denní strop ${perDay} kódů` };
  return { ok: true, reason: 'ok' };
}

const QUIET_FROM = 22 * 60;
const QUIET_TO = 7 * 60;
/** Tiché hodiny 22:00–07:00 (port: v pásmu `timeZone`, výchozí Praha jako upstream). */
export const quiet = (now, timeZone = DEFAULT_TIME_ZONE) => { const m = pragueNow(now, timeZone).minutes; return m >= QUIET_FROM || m < QUIET_TO; };

/** Nejbližší 07:00 (v pásmu) od chvíle `t` (epoch s) v tichých hodinách; korekce o rozdíl kvůli přechodu času v noci. */
function nextSevenAm(t, timeZone) {
  const m = pragueNow(new Date(t * 1000), timeZone).minutes;
  const until = m >= QUIET_FROM ? 24 * 60 - m + QUIET_TO : QUIET_TO - m;
  let cand = t - (t % 60) + until * 60;
  const got = pragueNow(new Date(cand * 1000), timeZone).minutes;
  if (got !== QUIET_TO) cand += (QUIET_TO - got) * 60;
  return cand;
}

/** `riskB.vetoNight`: jen přesné `true` pouští veto i v tichých hodinách; cokoli jiného (i chybějící) = noc čeká na 07:00. */
export const vetoNightOn = (cfg) => cfg?.riskB?.vetoNight === true;

/**
 * Nejdřív kdy (`nb`) smí kapitán sloučit: `t + vetoMin·60 + 120` (rezerva na polling bota). V tichých hodinách 22:00–07:00 Praha
 * nejdřív `07:00 + vetoMin·60 + 120` — vlastník má celou lhůtu po probuzení, ranní běh 06:30 nic vetem nesloučí.
 */
export function nbFor(t, { vetoMin, vetoNight, timeZone } = {}) {
  if (!Number.isSafeInteger(t) || t <= 0 || !Number.isInteger(vetoMin) || vetoMin <= 0) throw new Error('neplatné t / vetoMin');
  const lead = vetoMin * 60 + 120;
  const base = t + lead;
  // POUCENI(#1208): vlastník 13. 11. — riziko B vetem i v noci jen s `vetoNight === true` (přesně); chybějící / jiná hodnota = noc čeká
  // na 07:00 + lead (fail closed). Test: recenzent-signer.test.mjs „vetoNight“.
  if (vetoNight === true) return base;
  return quiet(new Date(t * 1000), timeZone) ? Math.max(base, nextSevenAm(t, timeZone) + lead) : base;
}

const toMin = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + m; };
const dayIndex = (date) => Math.round(Date.parse(`${date}T00:00:00Z`) / 86_400_000);

/** První běh kapitána (denní hodinové sloty + ranní `morning.captain`) ≥ nb, jako `HH:MM` / `zítra HH:MM` vzhledem k `now`. */
export function captainRunLabel(nb, { cfg, now, timeZone, lang }) {
  // POUCENI(#1151): kapitán slučuje i v noci (VLAK-NOC-1), ale PR rizika B veto v tichých hodinách nevezme (nbFor → 07:00) —
  // štítek smí slíbit jen slot, kde ho opravdu vezme: noční hodinové sloty (22:00–07:00) se přeskočí, ranní 06:30 zůstává.
  // S `riskB.vetoNight === true` (#1208) nbFor noc neposouvá → noční sloty platí.
  const night = vetoNightOn(cfg);
  const day = hourlySlots(cfg).map(toMin).filter((m) => night || (m >= QUIET_TO && m < QUIET_FROM));
  const slots = [...new Set([...day, ...(cfg?.morning?.captain ? [toMin(cfg.morning.captain)] : [])])].filter(Number.isFinite).sort((a, b) => a - b);
  if (slots.length === 0) throw new Error('kapitán nemá žádné sloty');
  const at = pragueNow(new Date(nb * 1000), timeZone);
  let offset = dayIndex(at.date) - dayIndex(pragueNow(now, timeZone).date);
  // POUCENI(#1007): nb se zaokrouhluje NAHORU na celou minutu — slot ve stejné minutě jako nb s nenulovými sekundami je dřív než nb.
  const nbMin = at.minutes + (nb % 60 === 0 ? 0 : 1);
  let slot = slots.find((s) => s >= nbMin);
  if (slot === undefined) { slot = slots[0]; offset += 1; }
  const tr = translator(isLanguage(lang) ? lang : LEGACY_LANGUAGE);
  const word = offset === 0 ? '' : offset === 1 ? tr('approval.veto.day.1') : offset === 2 ? tr('approval.veto.day.2') : tr('approval.veto.day.n', { n: offset });
  return `${word}${pad(Math.floor(slot / 60))}:${pad(slot % 60)}`;
}

/**
 * Port: text je jen DATA pro adapter notify (T2f); core nic neodesílá.
 * Zpráva veta: řádek na PR `🟡 Sloučím #N (abc1234) v běhu kapitána ≥ HH:MM → 🚫 /veto_N · <odkaz>`; stín `ℹ️ (stín, režim tap) …`.
 * Jen číslo, krátká SHA, čas a jeden odkaz — žádný titulek ani text PR (TG-1). `items` = [{ n, sha, nb }].
 */
export function vetoMessage(items, { repo, cfg, now, shadow = false, timeZone, lang } = {}) {
  const tr = translator(isLanguage(lang) ? lang : LEGACY_LANGUAGE);
  if (!Array.isArray(items) || items.length === 0) throw new Error('prázdný seznam');
  if (typeof repo !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('neplatné repo');
  const lines = items.map(({ n, sha, nb }) => {
    if (!Number.isSafeInteger(n) || n <= 0 || typeof sha !== 'string' || !SHA_RE.test(sha) || !Number.isSafeInteger(nb)) throw new Error('neplatná položka');
    const tail = tr('approval.veto.tail', { n, sha: short(sha), when: captainRunLabel(nb, { cfg, now, timeZone, lang }), url: `https://github.com/${repo}/pull/${n}` });
    return tr(shadow ? 'approval.veto.shadow' : 'approval.veto.now', { tail });
  });
  return lines.join('\n');
}

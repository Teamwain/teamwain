// Ported from <upstream> scripts/release/lib/records-merge.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md) — AUTO-1 path A: a PR with fingerprints merges without a human, but ONLY when it is pure data.
// Unified with `records-guard.mjs` (T2e3b): the content checks (`fingerprintProblems`, `buildSaProblems`, `mergeableProblems`, `fileAt`, `MERGEABLE_WAIT_MS`) live THERE once; this file adds the merge-side logic
// (path allowlist, the build-account add-check, `inspectRecordsPr`, `mergeRecordsPr`, `rebaseRecordsPr`, `mergeRecordFile`). Pure functions + an injected GitHub client; nothing here throws: a failure = `{ status: 'waiting', reasons }`.
// Generalised: no `deploy/...` constants — everything comes from `layout = { fingerprintsDir, buildMigrated, defaultBranch }` (config `files.*`, `project.defaultBranch`; see `layoutOf`);
// the merge is `putMerge` (core/train/put-merge.mjs), never a direct PUT. Format of the build-account file: `formatBuildSa` (registry-format.mjs).
import { formatBuildSa } from './registry-format.mjs';
import { putMerge } from '#core/train/put-merge.mjs';
import { fingerprintProblems, buildSaProblems, mergeableProblems, fileAt, MERGEABLE_WAIT_MS } from './records-guard.mjs';
import { RECORDS_BRANCH_PREFIX } from './record-pr.mjs';

export { RECORDS_BRANCH_PREFIX };
/** Allowed file status in the PR: added / modified. Deleting, renaming and copying = no. */
const ALLOWED_STATUS = new Set(['added', 'modified']);
const SHA_RE = /^[0-9a-f]{40}$/;
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Layout of the records from the project config (`files.fingerprintsDir`, optional `files.buildMigrated`, `project.defaultBranch`). Throws on a missing directory / branch (fail closed). */
export function layoutOf(config) {
  const fingerprintsDir = config?.files?.fingerprintsDir;
  const defaultBranch = config?.project?.defaultBranch;
  if (!fingerprintsDir || !defaultBranch) throw new Error('records: files.fingerprintsDir and project.defaultBranch are required');
  return { fingerprintsDir, buildMigrated: config.files.buildMigrated ?? null, defaultBranch };
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Is the path allowed in a PR with fingerprints? `<fingerprintsDir>/<name>.json` or the build-account file. */
export const isRecordsFile = (path, layout) => new RegExp(`^${escapeRe(layout.fingerprintsDir)}/[A-Za-z0-9_][A-Za-z0-9_.-]*\\.json$`).test(path) || (layout.buildMigrated !== null && path === layout.buildMigrated);

const FN_NAME_RE = /^[A-Za-z0-9_]+$/;

/**
 * RECORDS-AUTO-1: `deploy/build-sa-migrated.json` smí oproti základně změnit JEDINÉ — přibýt přesně jedno očekávané jméno funkce
 * (vstup workflow deploy-new-fn). Nic neubývá, nepřibývá jiné jméno ani druhé jméno, ostatní pole souboru zůstávají. Fail closed.
 * @param baseText  obsah souboru na základně PR; @param nextText obsah na hlavě PR; @param expected očekávané jméno funkce
 */
export function buildSaAddProblems(path, baseText, nextText, expected) {
  // APPCOPY-WF-1 (#731): `expected` může být SEZNAM jmen oddělený čárkou (deploy-appcopy: pevná trojice). Přibýt smí přesně ta z nich, která
  // ve základně ještě nejsou (aspoň jedna), nic jiného; jediné jméno bez čárky se chová jako dřív (deploy-new-fn).
  if (typeof expected === 'string' && expected.includes(',')) return buildSaAddListProblems(path, baseText, nextText, expected.split(','));
  if (typeof expected !== 'string' || !FN_NAME_RE.test(expected)) return [`${path}: očekávané jméno funkce chybí nebo má neplatný tvar`];
  let base; let next;
  try { base = JSON.parse(baseText); next = JSON.parse(nextText); } catch { return [`${path}: základna nebo hlava PR není platný JSON`]; }
  if (!isPlainObject(base) || !isPlainObject(next) || !Array.isArray(base.functions) || !Array.isArray(next.functions)) return [`${path}: nelze porovnat se základnou`];
  const out = [];
  const before = new Set(base.functions);
  const after = new Set(next.functions);
  const removed = [...before].filter((n) => !after.has(n));
  const added = [...after].filter((n) => !before.has(n));
  if (removed.length) out.push(`${path}: ze seznamu zmizelo: ${removed.slice(0, 3).join(', ')}`);
  if (added.length !== 1 || added[0] !== expected) out.push(`${path}: smí přibýt jen ${JSON.stringify(expected)} (přibylo: ${JSON.stringify(added.slice(0, 3))})`);
  if (next.functions.length !== base.functions.length + 1) out.push(`${path}: počet jmen se musí zvýšit přesně o 1`);
  const rest = (d) => JSON.stringify(Object.fromEntries(Object.entries(d).filter(([k]) => k !== 'functions').sort(([a], [b]) => (a < b ? -1 : 1))));
  if (rest(base) !== rest(next)) out.push(`${path}: změnilo se i jiné pole než functions`);
  return out;
}

function buildSaAddListProblems(path, baseText, nextText, names) {
  if (names.some((n) => !FN_NAME_RE.test(n)) || new Set(names).size !== names.length) return [`${path}: očekávaný seznam jmen funkcí má neplatný tvar`];
  let base; let next;
  try { base = JSON.parse(baseText); next = JSON.parse(nextText); } catch { return [`${path}: základna nebo hlava PR není platný JSON`]; }
  if (!isPlainObject(base) || !isPlainObject(next) || !Array.isArray(base.functions) || !Array.isArray(next.functions)) return [`${path}: nelze porovnat se základnou`];
  const out = [];
  const before = new Set(base.functions);
  const after = new Set(next.functions);
  const removed = [...before].filter((n) => !after.has(n));
  const added = [...after].filter((n) => !before.has(n)).sort();
  const want = names.filter((n) => !before.has(n)).sort();
  if (removed.length) out.push(`${path}: ze seznamu zmizelo: ${removed.slice(0, 3).join(', ')}`);
  if (!added.length || added.join() !== want.join()) out.push(`${path}: smí přibýt jen ${JSON.stringify(want)} (přibylo: ${JSON.stringify(added.slice(0, 5))})`);
  if (next.functions.length !== base.functions.length + added.length) out.push(`${path}: počet jmen neodpovídá přidaným jménům`);
  const rest = (d) => JSON.stringify(Object.fromEntries(Object.entries(d).filter(([k]) => k !== 'functions').sort(([a], [b]) => (a < b ? -1 : 1))));
  if (rest(base) !== rest(next)) out.push(`${path}: změnilo se i jiné pole než functions`);
  return out;
}

/**
 * Smí se PR s těmito změnami sloučit bez člověka?
 * @param files    [{ filename, status, content }] — změněné soubory PR (GitHub `status`: added | modified | removed | renamed …)
 *                 a jejich obsah na hlavě PR (u build-sa-migrated.json i `baseContent` = obsah na základně PR)
 * @param mergeable  výsledek GitHubu: true = bez konfliktu, false = konflikt, null/undefined = zatím neznámé (= nesmí se)
 * @param buildSa  RECORDS-AUTO-1 (cesta A): `{ add }` = jediné jméno, které smí do build-sa-migrated.json přibýt ('' = žádné → změna souboru se odmítne).
 *                 `undefined` = starší chování (cesta B, lokální `record.mjs --pr`): jen kontrola schématu.
 * @returns {{ ok: boolean, reasons: string[] }} — `ok:false` vždy s alespoň jedním důvodem
 */
export function allowRecordsAutoMerge(files, { mergeable = null, buildSa = undefined, layout } = {}) {
  const reasons = [];
  if (!layout?.fingerprintsDir) return { ok: false, reasons: ['layout: chybí files.fingerprintsDir (fail closed)'] };
  if (!Array.isArray(files) || files.length === 0) return { ok: false, reasons: ['PR nemá žádné změněné soubory'] };
  for (const f of files) {
    const path = typeof f?.filename === 'string' ? f.filename : '';
    if (!isRecordsFile(path, layout)) { reasons.push(`soubor mimo povolený seznam: ${JSON.stringify(path.slice(0, 120))}`); continue; }
    if (!ALLOWED_STATUS.has(f.status)) { reasons.push(`${path}: stav ${JSON.stringify(f.status)} není povolen (jen přidání / úprava)`); continue; }
    if (typeof f.content !== 'string' || f.content === '') { reasons.push(`${path}: obsah nejde přečíst`); continue; }
    if (path !== layout.buildMigrated) { reasons.push(...fingerprintProblems(path, f.content, layout.fingerprintsDir)); continue; }
    const schema = buildSaProblems(path, f.content);
    reasons.push(...schema);
    if (buildSa !== undefined && !schema.length) {
      if (f.status !== 'modified') reasons.push(`${path}: v tomto běhu smí být jen upraven, ne ${JSON.stringify(f.status)}`);
      else reasons.push(...buildSaAddProblems(path, f.baseContent ?? '', f.content, buildSa?.add));
    }
  }
  reasons.push(...mergeableProblems(mergeable));
  return { ok: reasons.length === 0, reasons };
}


const sleepDefault = (ms) => new Promise((r) => setTimeout(r, ms));
// POUCENI(#861): MERGEABLE_WAIT_MS (the growing pauses while GitHub computes `mergeable`) lives in records-guard.mjs.
const encodePath = (p) => p.split('/').map(encodeURIComponent).join('/');
const short = (e) => String(e?.message ?? e).replace(/\s+/g, ' ').slice(0, 300);


/**
 * Ověří PR s otisky pojistkou `allowRecordsAutoMerge` (nic nesloučí). Společné pro cestu A (REST) i B (`gh pr merge`).
 * `waitMs`: pauzy mezi čteními PR, dokud je `mergeable` null (výchozí `MERGEABLE_WAIT_MS`, ~3 min); testy dávají kratší seznam.
 * `expectedHeadSha` (cesta A): SHA commitu, který pushnul krok před sloučením; jiná hlava PR = zamítnuto (viz kontrola níže).
 * @returns {{ ok: boolean, merged: boolean, reasons: string[], headSha: string, url: string }} nikdy nevyhazuje
 */
export async function inspectRecordsPr({ gh, number, layout, buildSa = undefined, expectedHeadSha = undefined, baseSha = undefined, sleep = sleepDefault, waitMs = MERGEABLE_WAIT_MS }) {
  const url = `https://github.com/${gh.repo}/pull/${number}`;
  const no = (...reasons) => ({ ok: false, merged: false, reasons, headSha: '', url });
  try {
    let pr = await gh.call('GET', `/pulls/${number}`);
    if (pr.merged) return { ok: false, merged: true, reasons: [], headSha: '', url };
    if (pr.state !== 'open') return no(`PR není otevřený (${pr.state})`);
    if (pr.draft) return no('PR je koncept (draft)');
    if (!String(pr.head?.ref ?? '').startsWith(RECORDS_BRANCH_PREFIX)) return no(`větev ${JSON.stringify(pr.head?.ref)} nezačíná ${RECORDS_BRANCH_PREFIX}`);
    if (pr.head?.repo?.full_name !== gh.repo || pr.base?.repo?.full_name !== gh.repo) return no('PR nepochází z tohoto repozitáře (fork)');
    if (pr.base?.ref !== layout.defaultBranch) return no(`cílová větev je ${JSON.stringify(pr.base?.ref)}, ne ${layout.defaultBranch}`);
    // `mergeable` GitHub dopočítává asynchronně: null = ještě nevím.
    for (let i = 0; pr.mergeable == null && i < waitMs.length; i += 1) {
      await sleep(waitMs[i]);
      pr = await gh.call('GET', `/pulls/${number}`);
    }
    const headSha = pr.head.sha;
    // RECORDS-AUTO-1: hlava PR musí být přesně commit, který pushnul krok před sloučením (`git rev-parse HEAD`). Jinou hlavu (push do
    // `deploy-records/<run>` mezi založením PR a kontrolou) nečteme ani nerazítkujeme. `undefined` = bez kontroly (cesta B); jiná než 40znaková SHA = fail closed.
    if (expectedHeadSha !== undefined && (typeof expectedHeadSha !== 'string' || !SHA_RE.test(expectedHeadSha))) return no('očekávaná hlava PR chybí nebo není 40znaková SHA');
    if (expectedHeadSha !== undefined && headSha !== expectedHeadSha) return no(`hlava PR (${String(headSha).slice(0, 12)}) není commit pushnutý během běhu (${expectedHeadSha.slice(0, 12)})`);
    const changed = await gh.paginate(`/pulls/${number}/files`);
    const files = [];
    for (const f of changed) {
      // Obsah čteme jen u povolených cest; cokoli jiného guard odmítne i bez něj.
      const entry = { filename: f.filename, status: f.status, content: isRecordsFile(f.filename ?? '', layout) ? await fileAt(gh, f.filename, headSha) : '' };
      // Základna se čte jen pro build-sa-migrated.json a jen když volající chce kontrolu „přibylo jen jedno jméno“.
      // SMYČKA-1: po přestavbě na master (`rebaseRecordsPr`) je základnou ten master (= merge-base, proti kterému squash počítá diff).
      if (buildSa !== undefined && f.filename === layout.buildMigrated) entry.baseContent = await fileAt(gh, f.filename, baseSha ?? pr.base.sha).catch(() => '');
      files.push(entry);
    }
    const verdict = allowRecordsAutoMerge(files, { mergeable: pr.mergeable, buildSa, layout });
    return verdict.ok ? { ok: true, merged: false, reasons: [], headSha, url } : { ...no(...verdict.reasons), headSha };
  } catch (err) {
    return no(`kontrola PR selhala: ${short(err)}`);
  }
}


// ── BĚH Y: razítko brány pro PR s otisky (ruleset masteru) ───────────────────────────────────────────────────────

/**
 * Řádky `git grep -n` nad *.md, které jsou KOTVOU (komentář `<!-- … src: … -->`) mířící do souborů PR s otisky.
 * Takový PR by mohl rozbít Docs Verify (kotva `count:` / `expect:` v otisku) — pak se Docs Verify za něj nezapisuje.
 * @param grepLines  výstup `git grep -n -E 'deploy/(fingerprints/|build-sa-migrated)' -- '*.md'` po řádcích (`soubor:řádek:text`)
 * @param changed    změněné soubory PR (jen povolené cesty)
 * @returns {string[]} `soubor:řádek` kotev mířících do změněných souborů (prázdné = žádná)
 */
export function anchorsIntoRecords(grepLines, changed, layout) {
  const out = [];
  for (const line of grepLines) {
    const m = /^([^:]+):(\d+):(.*)$/.exec(line);
    if (!m) continue;
    // Cíl kotvy je cesta za `src:`; zmínka cesty jinde v komentáři (třeba `expect:"… deploy/fingerprints/** …"`) cílem není.
    for (const a of m[3].matchAll(/<!--\s*src:\s*(\S+)/g)) {
      const target = a[1];
      if (changed.includes(target) || target.startsWith(`${layout.fingerprintsDir}/`)) { out.push(`${m[1]}:${m[2]}`); break; }
    }
  }
  return out;
}

/**
 * Cesta A: ověří PR s otisky a slije ho (squash), JEN když projde `allowRecordsAutoMerge`.
 * Slučuje přesně ověřenou hlavu (`sha`): kdyby se PR mezi kontrolou a sloučením změnilo, GitHub sloučení odmítne.
 * BĚH Y: `stamp(headSha)` → { ok, notes } — zapíše razítko brány AŽ PO pojistce, těsně před sloučením (nezapsané = čeká na člověka).
 * @returns {{ status: 'merged' | 'waiting', reasons: string[], url: string }} nikdy nevyhazuje
 */
export async function mergeRecordsPr({ gh, number, layout, stamp = null, rebase = false, ...opts }) {
  // SMYČKA-1 (#924): větev pozadu za masterem se nejdřív přestaví na aktuální master (jen klíče změněné tímto nasazením).
  if (rebase) {
    const rb = await rebaseRecordsPr({ gh, number, layout, expectedHeadSha: opts.expectedHeadSha, sleep: opts.sleep });
    if (!rb.ok) return { status: 'waiting', reasons: rb.reasons, url: `https://github.com/${gh.repo}/pull/${number}` };
    if (rb.rebuilt) { opts.expectedHeadSha = rb.headSha; opts.baseSha = rb.baseSha; }
  }
  const v = await inspectRecordsPr({ gh, number, layout, ...opts });
  if (v.merged) return { status: 'merged', reasons: [], url: v.url };
  if (!v.ok) return { status: 'waiting', reasons: v.reasons, url: v.url };
  if (stamp) {
    const s = await stamp(v.headSha).catch((err) => ({ ok: false, notes: [short(err)] }));
    if (!s?.ok) return { status: 'waiting', reasons: [`razítko brány se nezapsalo: ${(s?.notes ?? []).join('; ') || 'neznámá chyba'}`], url: v.url };
  }
  // Port: the ONLY merge call of the records path is `putMerge` (no blind retry; a lost response is confirmed by a GET on the verified head).
  const r = await putMerge(gh, number, v.headSha, { merge_method: 'squash', sha: v.headSha });
  if (r.status === 200) return { status: 'merged', reasons: [], url: v.url };
  const after = await gh.call('GET', `/pulls/${number}`).catch(() => null);
  if (after?.merged) return { status: 'merged', reasons: [], url: v.url };
  return { status: 'waiting', reasons: [`sloučení odmítnuto: HTTP ${r.status} ${short(r.data?.message ?? '')}`], url: v.url };
}

// ── SMYČKA-1 (#924): přestavba PR s otisky na aktuální master ───────────────────────────────────────────────────

const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isSorted = (xs) => xs.every((x, i) => i === 0 || String(xs[i - 1]) <= String(x));

/** 3cestné sloučení objektu po klíčích: klíč změněný jen námi = náš, jen masterem = master, oběma stejně = ok, jinak konflikt. */
function mergeKeys(base, head, master, skip, where, conflicts) {
  const out = { ...master };
  for (const k of new Set([...Object.keys(base), ...Object.keys(head)])) {
    if (skip.has(k) || eq(head[k], base[k])) continue;
    if (eq(master[k], base[k]) || eq(master[k], head[k])) { if (head[k] === undefined) delete out[k]; else out[k] = head[k]; }
    else conflicts.push(`${where}${k}: master ho mezitím změnil jinak (${JSON.stringify(base[k])} → ${JSON.stringify(master[k])}, my → ${JSON.stringify(head[k])})`);
  }
  return out;
}

/**
 * Obsah souboru s otisky po přestavbě na master: master + JEN klíče, které změnilo tohle nasazení (base → head).
 * Otisk: `functions` po klíčích, `commit`/`recordedAt` jako dvojice z novějšího záznamu, ostatní pole po klíčích.
 * build-sa-migrated.json: master + přidaná jména (odebrání = konflikt), ostatní pole po klíčích, zápis přes formatBuildSa.
 * Text `''` = soubor na té revizi není. @returns {{ ok: boolean, text?: string, reasons: string[] }} nikdy nevyhazuje
 */
export function mergeRecordFile(path, baseText, headText, masterText, layout) {
  let base; let head; let master;
  try { base = baseText ? JSON.parse(baseText) : {}; head = JSON.parse(headText); master = masterText ? JSON.parse(masterText) : null; } catch { return { ok: false, reasons: [`${path}: base, hlava nebo master není platný JSON`] }; }
  if (master === null) return { ok: true, text: headText, reasons: [] };
  if (![base, head, master].every(isPlainObject)) return { ok: false, reasons: [`${path}: kořen musí být objekt`] };
  const conflicts = [];
  if (path === layout?.buildMigrated) {
    const [b, h, m] = [base, head, master].map((d) => (Array.isArray(d.functions) ? d.functions : null));
    if (!h || !m || (baseText && !b)) return { ok: false, reasons: [`${path}: functions musí být pole`] };
    const removed = (b ?? []).filter((n) => !h.includes(n));
    if (removed.length) return { ok: false, reasons: [`${path}: nasazení jména odebíralo (${removed.slice(0, 3).join(', ')}) — přestavba jen přidává`] };
    const doc = mergeKeys(base, head, master, new Set(['functions']), `${path} › `, conflicts);
    doc.functions = [...m, ...h.filter((n) => !(b ?? []).includes(n) && !m.includes(n))];
    if (conflicts.length) return { ok: false, reasons: conflicts };
    try { return { ok: true, text: formatBuildSa(doc), reasons: [] }; } catch (err) { return { ok: false, reasons: [`${path}: ${short(err)}`] }; }
  }
  const pair = new Set(['commit', 'recordedAt', 'functions']);
  const doc = mergeKeys(base, head, master, pair, `${path} › `, conflicts);
  const [bf, hf, mf] = [base, head, master].map((d) => (isPlainObject(d.functions) ? d.functions : {}));
  const fns = mergeKeys(bf, hf, mf, new Set(), `${path} › functions.`, conflicts);
  if (conflicts.length) return { ok: false, reasons: conflicts };
  doc.functions = isSorted(Object.keys(mf)) ? Object.fromEntries(Object.keys(fns).sort().map((k) => [k, fns[k]])) : fns;
  const ours = !eq(head.commit, base.commit) || !eq(head.recordedAt, base.recordedAt);
  if (ours && !(Date.parse(master.recordedAt) > Date.parse(head.recordedAt))) { doc.commit = head.commit; doc.recordedAt = head.recordedAt; }
  // pořadí klíčů jako na masteru (diff v PR pak ukáže jen změněné řádky)
  return { ok: true, text: `${JSON.stringify(doc, null, 2)}\n`, reasons: [] };
}

/**
 * Cesta A: je-li větev `deploy-records/<run>` pozadu za masterem, vytvoří commit [hlava PR, master] se stromem
 * master + `mergeRecordFile` pro každý soubor PR a posune větev (fast-forward, bez force). Konflikt klíče = nic se nemění (fail closed).
 * Volá se jen s ověřenou hlavou (`expectedHeadSha`); jiný stav PR nechá na `inspectRecordsPr` (ten ho odmítne s důvodem).
 * @returns {{ ok: true, rebuilt: boolean, headSha?: string, baseSha?: string } | { ok: false, reasons: string[] }} nikdy nevyhazuje
 */
export async function rebaseRecordsPr({ gh, number, layout, expectedHeadSha, sleep = sleepDefault, waitMs = [2000, 3000, 5000, 8000, 13000] }) {
  const skip = { ok: true, rebuilt: false };
  try {
    const pr = await gh.call('GET', `/pulls/${number}`);
    if (pr.merged || pr.state !== 'open' || !String(pr.head?.ref ?? '').startsWith(RECORDS_BRANCH_PREFIX) || pr.head?.repo?.full_name !== gh.repo) return skip;
    if (!SHA_RE.test(expectedHeadSha ?? '') || pr.head.sha !== expectedHeadSha) return skip;
    const master = (await gh.call('GET', `/git/ref/heads/${encodePath(pr.base.ref)}`)).object.sha;
    const cmp = await gh.call('GET', `/compare/${master}...${pr.head.sha}`);
    if (!(cmp.behind_by > 0)) return skip;
    const mergeBase = cmp.merge_base_commit?.sha;
    const files = await gh.paginate(`/pulls/${number}/files`);
    if (!SHA_RE.test(mergeBase ?? '') || !files.length || files.some((f) => !isRecordsFile(f.filename ?? '', layout) || !ALLOWED_STATUS.has(f.status))) return skip;
    const read = (path, ref) => fileAt(gh, path, ref).catch(() => '');
    const tree = [];
    const reasons = [];
    for (const f of files) {
      const m = mergeRecordFile(f.filename, await read(f.filename, mergeBase), await read(f.filename, pr.head.sha), await read(f.filename, master), layout);
      if (!m.ok) reasons.push(...m.reasons); else tree.push({ path: f.filename, mode: '100644', type: 'blob', content: m.text });
    }
    if (reasons.length) return { ok: false, reasons: ['přestavba na aktuální master: konflikt otisků (nesloučeno, fail closed)', ...reasons] };
    const masterTree = (await gh.call('GET', `/git/commits/${master}`)).tree.sha;
    const t = await gh.call('POST', '/git/trees', { base_tree: masterTree, tree });
    const message = `deploy: otisky přestavěny na master ${master.slice(0, 8)} [docs-skip] jen klíče změněné tímto nasazením (SMYČKA-1)`;
    const c = await gh.call('POST', '/git/commits', { message, tree: t.sha, parents: [pr.head.sha, master] });
    const upd = await gh.raw('PATCH', `/git/refs/heads/${encodePath(pr.head.ref)}`, { sha: c.sha, force: false });
    if (upd.status !== 200) return { ok: false, reasons: [`přestavba na master: posun větve odmítnut (HTTP ${upd.status})`] };
    for (let i = 0; i <= waitMs.length; i += 1) {
      if ((await gh.call('GET', `/pulls/${number}`)).head?.sha === c.sha) return { ok: true, rebuilt: true, headSha: c.sha, baseSha: master };
      if (i < waitMs.length) await sleep(waitMs[i]);
    }
    return { ok: false, reasons: ['přestavba na master: nová hlava se v PR neprojevila'] };
  } catch (err) {
    return { ok: false, reasons: [`přestavba na master selhala: ${short(err)}`] };
  }
}

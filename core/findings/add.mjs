// Ported from <upstream> scripts/findings/add.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
//
// core/findings/add.mjs — založí nový nález ve stavu INBOX (C6, D98).
//
//   node core/findings/bin/add.mjs --title "…" --area backend --severity P2 --source "chat 23. 9." \
//     [--related FND-002] [--body "…" | --body-file cesta.md] [--root <repo>]
//
// VÍCE EVIDENCÍ: `--root <cesta>` míří na kořen cílového projektu; prefix ID, název repa a tvar starých ID
// se berou z jeho configu (viz lib/model.mjs). Bez `--root` je to projekt z projectRoot().
//
// TRIÁŽ PŘI ZALOŽENÍ (jen pro naplnění evidence po auditu / migraci, D106):
//   --status OPEN|UNVERIFIED  místo INBOX; vyžaduje popis (--body / --body-file)
//   --legacy-id <ID>          nález migrovaný ze starého ledgeru (INBOXem nikdy neprošel, D106 b);
//                             UNVERIFIED smí jen s ním
//   --labels security         štítek (D101 e)
//   --reported RRRR-MM-DD     datum původního záznamu
// FIXED / CLOSED a další stavy sem nepatří — FIXED zapisuje jen `verify.mjs` (P8).
//
// HROMADNĚ: `--batch plan.json [--dry-run]` — pole položek {key?, title, area, severity, source,
// status?, legacy_id?, labels?, reported?, related?, body}. `related` smí obsahovat `@key` =
// nález založený dřív ve stejné dávce. Výstup je tabulka klíč → ID.
//
// SOUBĚH — proč dvě session nedostanou stejné číslo
// Číslo se nevybírá „podívám se na maximum a zapíšu". Mezi pohledem a zápisem
// by jiná session mohla zapsat totéž číslo a jeden soubor by přepsal druhý.
// Místo toho: kandidát = maximum + 1 a soubor se vytvoří přes `open(…, 'wx')`
// (O_CREAT | O_EXCL). To je jedna atomická operace jádra: když soubor mezitím
// vznikl, vrátí EEXIST a skript zkusí další číslo. Existující soubor se tedy
// NIKDY nepřepíše — ani omylem, ani v souběhu (test: 8 procesů naráz).
//
// Co tohle NEŘEŠÍ: dvě VĚTVE (nebo dva počítače), které nezávisle založí
// WEB-004. Tam atomicita souborového systému nepomůže. Pojistka je, že git při
// sloučení ohlásí konflikt add/add na stejné cestě (nic se tiše nepřepíše)
// a lint odmítne duplicitní `id`. Druhý soubor se pak přejmenuje na další číslo.
//
// INBOX.md se NEDOPLŇUJE. Dřív každý nový nález připsal řádek na konec společného INBOX.md, takže dva PR
// s nálezy měly vždy konflikt na stejném místě (a kapitán, který větev aktualizuje přes GitHub update-branch,
// ho nevyřeší — `merge=union` z .gitattributes GitHub nezná). Nález je jen nový soubor `WEB-###.md` se stavem
// INBOX; fronta nezatříděných je odvozená z těchto souborů (`npm run findings:status`). Soubor INBOX.md zůstává
// jako archiv dřívějších hlášení (lib/inbox.mjs).

import { closeSync, existsSync, openSync, readdirSync, readFileSync, writeFileSync, writeSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  AREAS, SEVERITIES, LABELS,
  repoConfig, findingsDir, idToNumber, numberToId, DEFAULT_PREFIX,
} from './lib/model.mjs';
import { formatScalar } from './lib/yaml.mjs';
import { personalDataKind } from './lib/personal.mjs';
import { parseArgs, rootFrom } from './lib/args.mjs';

export { parseArgs };

const MAX_ATTEMPTS = 50;
/** Stavy, ve kterých smí nález vzniknout. Ostatní vznikají změnou (FIXED jen přes verify.mjs). */
export const CREATE_STATES = ['INBOX', 'OPEN', 'UNVERIFIED'];
const PLACEHOLDER = '_Popis doplní triáž: co se děje, kde (soubor:řádek), dopad, důkaz._';

export function nextCandidate(dir, fileRe) {
  if (!existsSync(dir)) return 1;
  let max = 0;
  for (const name of readdirSync(dir)) {
    if (fileRe.test(name)) max = Math.max(max, idToNumber(name.slice(0, -3)));
  }
  return max + 1;
}

export function renderFinding({
  id, title, area, severity, source, related = [], date, body, repo,
  status = 'INBOX', legacyId = null, labels = [],
}) {
  const header = [
    'type: ledger',
    `repo: ${repo}`,
    `id: ${id}`,
    `title: ${formatScalar(title)}`,
    `status: ${status}`,
    `area: ${area}`,
    `severity: ${severity}`,
    `source: ${formatScalar(source)}`,
    `reported: ${date}`,
    `related: ${formatScalar(related)}`,
    ...(labels.length ? [`labels: ${formatScalar(labels)}`] : []),
    `legacy_id: ${legacyId ? formatScalar(legacyId) : 'null'}`,
    'reason: null',
    'duplicate_of: null',
    'verify:',
    '  command: null',
    '  tests: []',
    '  fix_commit: null',
    '  failed_at: null',
    '  passed_at: null',
    '  manual: null',
    'deployed: null',
  ];
  const text = body?.trim() || PLACEHOLDER;
  return `---\n${header.join('\n')}\n---\n\n# ${id} — ${title}\n\n${text}\n`;
}

const asList = (v) => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [])
  .map((s) => String(s).trim()).filter(Boolean);

/** Zvaliduje pole nálezu a vrátí je normalizovaná. Nic nezapisuje. */
export function checkFields(root, fields) {
  const cfg = repoConfig(root);
  const title = String(fields.title ?? '').replace(/[\r\n]+/g, ' ').trim();
  if (!title) throw new Error('chybí --title');
  if (!AREAS.includes(fields.area)) throw new Error(`--area musí být jedna z: ${AREAS.join(' ')}`);
  if (!SEVERITIES.includes(fields.severity)) throw new Error(`--severity musí být jedna z: ${SEVERITIES.join(' ')}`);
  const source = String(fields.source ?? '').trim();
  if (!source) throw new Error('chybí --source (odkud nález je: chat, session, audit, admin…)');

  const status = fields.status ?? 'INBOX';
  if (!CREATE_STATES.includes(status)) {
    throw new Error(`--status musí být jedna z: ${CREATE_STATES.join(' ')} (FIXED zapisuje jen findings:verify)`);
  }
  const legacyId = fields.legacy_id ?? fields.legacyId ?? null;
  if (legacyId !== null && !cfg.legacyRe.test(legacyId) && !cfg.foreignLegacyRe?.test(legacyId)) {
    throw new Error(`--legacy-id „${legacyId}" není starý tvar ID pro repo ${cfg.repo} (findings.config.json: legacy_id_pattern)`);
  }
  if (status === 'UNVERIFIED' && !legacyId) throw new Error('UNVERIFIED jen pro migrované nálezy — chybí --legacy-id');
  const labels = asList(fields.labels);
  for (const l of labels) if (!LABELS.includes(l)) throw new Error(`neznámý štítek „${l}" (${LABELS.join(' ')})`);
  const body = String(fields.body ?? '').trim();
  if (status !== 'INBOX' && !body) throw new Error(`stav ${status} vyžaduje popis (--body / --body-file): co, kde (soubor:řádek), dopad, důkaz`);
  const reported = fields.reported ?? null;
  if (reported !== null && !/^\d{4}-\d{2}-\d{2}$/.test(String(reported))) throw new Error('--reported musí být RRRR-MM-DD');

  // Osobní údaje: lint by je stejně odmítl — tady dřív, než vznikne soubor.
  for (const [where, text] of [['titulek', title], ['text', body]]) {
    const kind = personalDataKind(text);
    if (kind) throw new Error(`${where} obsahuje osobní údaj (${kind}) — nálezy jsou v repu a v adminu, osobní údaje do nich nepatří`);
  }
  const related = asList(fields.related);
  return { cfg, title, source, status, legacyId, labels, body, reported, related };
}

/**
 * Založí nález. Vrací { id, file }. Nikdy nepřepíše existující soubor.
 * @param {string} root  kořen cílového repa (WEB nebo APP)
 * @param {{title:string, area:string, severity:string, source:string, related?:string[], body?:string,
 *   status?:string, legacy_id?:string, labels?:string[], reported?:string}} fields
 * @param {{date?: string}} opts
 */
export function addFinding(root, fields, opts = {}) {
  const f = checkFields(root, fields);
  const date = f.reported ?? opts.date ?? new Date().toISOString().slice(0, 10);

  const dir = findingsDir(root);
  if (!existsSync(dir)) throw new Error(`${f.cfg.dir} neexistuje`);

  const id = createExclusive(dir, opts.startAt ?? nextCandidate(dir, f.cfg.fileRe), (candidate) => (
    renderFinding({
      id: candidate, title: f.title, area: fields.area, severity: fields.severity, source: f.source,
      related: f.related, date, body: f.body, repo: f.cfg.repo, status: f.status, legacyId: f.legacyId, labels: f.labels,
    })
  ), f.cfg.prefix);
  return { id, file: `${f.cfg.dir}/${id}.md` };
}

/**
 * Atomické založení od čísla `start` výš. `start` může být ZASTARALÉ (jiná
 * session mezitím soubor založila) — pak `wx` vrátí EEXIST a jde se o číslo dál.
 * Vrací založené ID.
 */
export function createExclusive(dir, start, render, prefix = DEFAULT_PREFIX) {
  let n = start;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++, n++) {
    const id = numberToId(n, prefix);
    let fd;
    try {
      fd = openSync(join(dir, `${id}.md`), 'wx'); // O_CREAT | O_EXCL — atomicky, nikdy nepřepíše
    } catch (err) {
      if (err.code === 'EEXIST') continue;
      throw err;
    }
    try {
      writeSync(fd, render(id));
    } finally {
      closeSync(fd);
    }
    return id;
  }
  throw new Error(`nepodařilo se najít volné číslo ani po ${MAX_ATTEMPTS} pokusech`);
}

/**
 * Dávka: pole položek podle pořadí. `related` smí obsahovat `@klíč` na položku založenou dřív
 * ve stejné dávce (dopředné odkazy se odmítnou — soubory se nepřepisují). Dávka se NEJDŘÍV
 * celá zvaliduje; při chybě v kterékoli položce nevznikne nic. `dryRun` nezapíše nic.
 * @returns {Array<{key: string|null, id: string, title: string}>}
 */
export function addBatch(root, items, { dryRun = false, date } = {}) {
  if (!Array.isArray(items) || items.length === 0) throw new Error('dávka musí být neprázdné pole');
  const keys = new Map();
  items.forEach((it, i) => {
    if (it.key !== undefined) {
      if (keys.has(it.key)) throw new Error(`položka ${i + 1}: klíč „${it.key}" je v dávce dvakrát`);
      keys.set(it.key, i);
    }
  });
  const resolveRelated = (it, i) => asList(it.related).map((r) => {
    if (!r.startsWith('@')) return r;
    const at = keys.get(r.slice(1));
    if (at === undefined) throw new Error(`položka ${i + 1} (${it.key ?? it.title}): related ${r} — klíč v dávce není`);
    if (at >= i) throw new Error(`položka ${i + 1} (${it.key ?? it.title}): related ${r} míří dopředu — seřaďte dávku tak, aby odkazovaný nález byl dřív`);
    return r;
  });
  // 1) validace všeho předem (bez zápisu)
  items.forEach((it, i) => {
    try {
      checkFields(root, { ...it, related: resolveRelated(it, i).filter((r) => !r.startsWith('@')) });
    } catch (err) {
      throw new Error(`položka ${i + 1} (${it.key ?? it.title}): ${err.message}`);
    }
  });
  // 2) zápis v pořadí
  const ids = new Map();
  const out = [];
  items.forEach((it, i) => {
    const related = resolveRelated(it, i).map((r) => (r.startsWith('@') ? ids.get(r.slice(1)) : r));
    const res = dryRun
      ? { id: `(dry-run #${i + 1})` }
      : addFinding(root, { ...it, related }, { date });
    if (it.key !== undefined) ids.set(it.key, res.id);
    out.push({ key: it.key ?? null, id: res.id, title: it.title });
  });
  return out;
}

function readBody(args) {
  if (typeof args['body-file'] === 'string') return readFileSync(resolve(args['body-file']), 'utf8');
  return typeof args.body === 'string' ? args.body : undefined;
}

export function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const root = rootFrom(args);
  const usage = 'Použití: node core/findings/bin/add.mjs --title "…" --area <oblast> --severity P0..P3 --source "…" [--related A,B] [--body "…"|--body-file f] [--root <repo>]\n'
    + '         node core/findings/bin/add.mjs --batch plan.json [--dry-run] [--root <repo>]';
  try {
    if (typeof args.batch === 'string') {
      const items = JSON.parse(readFileSync(resolve(args.batch), 'utf8'));
      const done = addBatch(root, items, { dryRun: args['dry-run'] === true });
      for (const d of done) console.log(`${args['dry-run'] === true ? '·' : '✅'} ${d.id}\t${d.key ?? ''}\t${d.title}`);
      if (typeof args.out === 'string') writeFileSync(resolve(args.out), `${JSON.stringify(done, null, 2)}\n`);
      console.log(`${args['dry-run'] === true ? 'dry-run' : 'založeno'}: ${done.length} nálezů`);
      return;
    }
    const related = typeof args.related === 'string' ? args.related.split(',').map((s) => s.trim()).filter(Boolean) : [];
    const res = addFinding(root, { ...args, legacy_id: args['legacy-id'], body: readBody(args), related }, { date: typeof args.date === 'string' ? args.date : undefined });
    console.log(`✅ ${res.id} založen (${args.status ?? 'INBOX'}): ${res.file}`);
    if (!args.status) console.log('   Další krok: triáž (stav OPEN, popis, verify.command) a commit.');
  } catch (err) {
    console.error(`❌ ${err.message}`);
    console.error(usage);
    process.exitCode = 1;
  }
}


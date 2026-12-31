// Ported from <upstream> scripts/findings/lint.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
//
// core/findings/lint.mjs — kontrola evidence nálezů (C6, D98).
//
// CO BLOKUJE (exit 1) — jen zhoršení, tedy rozbitý nový záznam:
//   • hlavička nejde přečíst, chybí povinné pole, neplatný stav/oblast/závažnost
//   • ID ve špatném tvaru, neodpovídá jménu souboru, nebo je dvakrát
//   • odkaz (`related`, `duplicate_of`, `legacy_id`) na ID, které neexistuje
//   • FIXED/CLOSED bez ověření: chybí dvojice failed_at + passed_at s povoleným
//     příkazem, ani úplné ruční ověření (kdo, kdy, na čem, artefakt, proč ne test)
//   • CLOSED bez `deployed` {cil, datum, kdo}
//   • WONTFIX / DUPLICATE / NOT-A-BUG bez `reason` (DUPLICATE i bez `duplicate_of`, nebo se smyčkou duplicit)
//   • UNVERIFIED bez `legacy_id` — do tohohle stavu se nový nález dostat nesmí
//   • z INBOX.md zmizel nebo se změnil existující řádek proti origin/master (nové řádky se nepřidávají, viz lib/inbox.mjs)
//   • e-mail nebo telefon v titulku či textu (C6 server, D101 d — nálezy se zrcadlí do adminu)
//   • `labels` mimo známé štítky (D101 e)
// Exit: 0 čisté · 1 rozbitý záznam · 2 lint sám selhal (nepovažovat za chybu záznamu).
//
// CO JEN HLÁSÍ (exit 0):
//   • růst počtu OPEN / UNVERIFIED proti baseline.json, OPEN nad 20 (signál, ne zákaz)
//   • odkazy do APP repa (FND-*, APP-*) — 🔴 tvrdé pravidlo: kontroly mezi repy
//     hlásí, NIKDY neblokují
//
// Starý ledger legacy ledger (`findings.legacyLedger`) se NElintuje — jen se z něj berou ID,
// aby šly ověřit odkazy. Proto zapojení do rychlé sady nezčervená kvůli
// starému dluhu (D98 e).
//
// JEDNY NÁSTROJE PRO DVA REPA: `--root <dir>` (nebo `--root=<dir>`) lintuje jiné repo (APP);
// prefix, název repa, tvar starých ID a základní větev bere z jeho `findings.config.json`.
// Odkazy do druhého repa (`APP-###` ↔ `WEB-###`) se ověří, když druhé repo leží vedle
// (`siblings` v configu) — chybějící cíl je jen VAROVÁNÍ, nikdy chyba (P11).
//
// Spuštění:  node core/findings/bin/lint.mjs [--json] [--write-baseline] [--root <dir>]

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { projectRoot } from '#core/config/index.mjs';
import {
  INBOX_FILE, BASELINE_FILE,
  STATES, TERMINAL_STATES, AREAS, SEVERITIES, LABELS, REQUIRED, COMMIT_RE,
  repoConfig, findingsDir, findingsRel, loadFindings, loadLegacyIds, loadAllowlist, matchAllowlist, loadBaseline, countByStatus,
} from './lib/model.mjs';
import { INBOX_MARKER, inboxLineRe, inboxPreservesBase } from './lib/inbox.mjs';
import { personalDataKind } from './lib/personal.mjs';

export const OPEN_SIGNAL = 20;

const KNOWN_KEYS = new Set([
  ...REQUIRED, 'reported', 'related', 'legacy_id', 'reason', 'duplicate_of', 'verify', 'deployed', 'labels',
]);
const VERIFY_KEYS = new Set(['command', 'tests', 'fix_commit', 'failed_at', 'passed_at', 'manual']);
const MANUAL_FIELDS = ['kdo', 'kdy', 'na_cem', 'artefakt', 'proc_ne_test'];
const DEPLOYED_FIELDS = ['cil', 'datum', 'kdo'];

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const filled = (v) => v !== null && v !== undefined && String(v).trim() !== '';

/** Druh odkazu: 'new' | 'legacy' | 'cross' | 'unknown' (tvary z configu repa). */
export function refKind(ref, cfg = repoConfig(projectRoot())) {
  if (cfg.idRe.test(ref)) return 'new';
  if (cfg.legacyRe.test(ref)) return 'legacy';
  if (cfg.crossRe.test(ref)) return 'cross';
  return 'unknown';
}

/**
 * Sousední repa, která leží vedle (podle `siblings` v configu): prefix → { ids, legacy }.
 * Jen čtení; nečitelné nebo chybějící repo se přeskočí (odkazy pak zůstanou jen hlášením).
 */
export function loadSiblings(root, cfg) {
  const out = new Map();
  for (const [prefix, rel] of Object.entries(cfg.siblings ?? {})) {
    const dir = resolve(root, rel);
    if (!existsSync(join(dir, findingsRel(dir)))) continue;
    try {
      const ids = new Set(loadFindings(dir).map((f) => f.header?.id).filter(Boolean));
      out.set(prefix, { ids, legacy: loadLegacyIds(dir), dir });
    } catch {
      // druhé repo je rozbité — to je jeho lint, ne tenhle
    }
  }
  return out;
}

/**
 * Hlavní funkce — čistá, bez výpisu, aby šla testovat na syntetice.
 * @param {string} root
 * @param {{ inboxBase?: string|null }} opts  obsah INBOX.md na základní větvi (null = nekontrolovat)
 */
export function lintRepo(root = projectRoot(), opts = {}) {
  const cfg = repoConfig(root);
  const siblings = opts.siblings ?? loadSiblings(root, cfg);
  const kind = (ref) => refKind(ref, cfg);
  const errors = [];
  const warnings = [];
  const infos = [];
  const err = (file, msg) => errors.push({ file, msg });
  const warn = (file, msg) => warnings.push({ file, msg });
  const info = (file, msg) => infos.push({ file, msg });
  /**
   * Odkaz do druhého repa. Tvrdé pravidlo (P11): mezi repy se NIKDY neblokuje — chybějící cíl je
   * varování, nedostupné repo jen informace.
   */
  const other = `${Object.keys(cfg.siblings ?? {})[0] ?? 'druhého'} repa`;
  const crossRef = (file, ref) => {
    const sib = siblings.get(ref.slice(0, ref.indexOf('-')));
    if (!sib) { info(file, `odkaz do ${other} ${ref} — neověřuje se odsud, jen hlášení`); return; }
    if (sib.ids.has(ref) || sib.legacy.has(ref)) info(file, `odkaz do ${other} ${ref} — cíl v sousedním repu existuje`);
    else warn(file, `odkaz do ${other} ${ref} — v sousedním repu takový nález není (jen hlášení, neblokuje)`);
  };

  const findings = loadFindings(root);
  const legacyIds = loadLegacyIds(root);
  const allowlist = loadAllowlist(root);

  // ── ID: tvar, soubor, jedinečnost ────────────────────────────────────────
  const byId = new Map();
  const byLegacy = new Map();
  for (const f of findings) {
    if (!cfg.fileRe.test(f.name)) err(f.file, `jméno souboru není ve tvaru ${cfg.prefix}-###.md`);
    if (f.parseError) { err(f.file, `hlavička: ${f.parseError}`); continue; }
    const id = f.header.id;
    if (typeof id !== 'string' || !cfg.idRe.test(id)) { err(f.file, `id „${id}" není ve tvaru ${cfg.prefix}-###`); continue; }
    if (`${id}.md` !== f.name) err(f.file, `id ${id} neodpovídá jménu souboru ${f.name}`);
    if (byId.has(id)) err(f.file, `id ${id} už má ${byId.get(id).file}`);
    else byId.set(id, f);
    const lid = f.header.legacy_id;
    if (filled(lid)) {
      if (byLegacy.has(lid)) err(f.file, `legacy_id ${lid} už migroval ${byLegacy.get(lid).file}`);
      else byLegacy.set(lid, f);
    }
  }

  const refExists = (ref) => {
    const k = kind(ref);
    if (k === 'new') return byId.has(ref);
    if (k === 'legacy') return legacyIds.has(ref) || byLegacy.has(ref);
    return false;
  };

  // ── Hlavička a stav ───────────────────────────────────────────────────────
  for (const f of findings) {
    if (f.parseError || !f.header) continue;
    const h = f.header;
    const file = f.file;

    for (const k of REQUIRED) if (!filled(h[k])) err(file, `chybí povinné pole \`${k}\``);
    for (const k of Object.keys(h)) if (!KNOWN_KEYS.has(k)) warn(file, `neznámé pole \`${k}\` (překlep?)`);
    if (filled(h.type) && h.type !== 'ledger') err(file, `type musí být \`ledger\` (je „${h.type}")`);
    if (filled(h.repo) && h.repo !== cfg.repo) err(file, `repo musí být \`${cfg.repo}\` (je „${h.repo}")`);
    if (filled(h.status) && !STATES.includes(h.status)) err(file, `neplatný stav „${h.status}" (${STATES.join(' ')})`);
    if (filled(h.area) && !AREAS.includes(h.area)) err(file, `neplatná oblast „${h.area}" (${AREAS.join(' ')})`);
    if (filled(h.severity) && !SEVERITIES.includes(h.severity)) err(file, `neplatná závažnost „${h.severity}" (${SEVERITIES.join(' ')})`);

    // osobní údaje (D101 d) — titulek i text jdou do zrcadla v adminu
    for (const [where, text] of [['titulek', h.title], ['text', f.body]]) {
      const kind = personalDataKind(text);
      if (kind) err(file, `${where} obsahuje osobní údaj (${kind}) — nálezy jsou v repu a v adminu, osobní údaje do nich nepatří`);
    }

    // labels (D101 e)
    if (h.labels !== null && h.labels !== undefined) {
      if (!Array.isArray(h.labels)) err(file, '`labels` musí být seznam');
      else for (const l of h.labels) if (!LABELS.includes(l)) err(file, `neznámý štítek „${l}" (${LABELS.join(' ')})`);
    }

    // related
    if (h.related !== null && h.related !== undefined && !Array.isArray(h.related)) {
      err(file, '`related` musí být seznam');
    }
    for (const ref of Array.isArray(h.related) ? h.related : []) {
      const k = kind(ref);
      if (k === 'cross') crossRef(file, ref);
      else if (k === 'unknown') err(file, `odkaz „${ref}" není známý tvar ID`);
      else if (ref === h.id) err(file, 'nález odkazuje sám na sebe');
      else if (!refExists(ref)) err(file, `odkaz na neexistující ID ${ref}`);
    }

    // legacy_id
    if (filled(h.legacy_id) && cfg.foreignLegacyRe?.test(h.legacy_id)) {
      // převod z ledgeru druhého repa: existence se ověří u souseda, ale jen jako hlášení (P11)
      const sib = siblings.get(h.legacy_id.slice(0, h.legacy_id.indexOf('-')));
      if (!sib) info(file, `legacy_id ${h.legacy_id} je z ledgeru druhého repa — neověřuje se odsud`);
      else if (sib.legacy.has(h.legacy_id)) info(file, `legacy_id ${h.legacy_id} — záznam v ledgeru druhého repa existuje`);
      else warn(file, `legacy_id ${h.legacy_id} — v ledgeru sousedního repa takový záznam není (jen hlášení, neblokuje)`);
    } else if (filled(h.legacy_id)) {
      if (kind(h.legacy_id) !== 'legacy') err(file, `legacy_id „${h.legacy_id}" není starý tvar ID`);
      else if (!legacyIds.has(h.legacy_id)) err(file, `legacy_id ${h.legacy_id} není v ${cfg.legacyLedger ?? 'legacy ledgeru'}`);
    }

    // verify
    const v = h.verify;
    let verifiedByScript = false;
    let verifiedManually = false;
    if (v !== null && v !== undefined) {
      if (!isObj(v)) err(file, '`verify` musí být mapa');
      else {
        for (const k of Object.keys(v)) if (!VERIFY_KEYS.has(k)) warn(file, `neznámé pole \`verify.${k}\``);
        for (const k of ['failed_at', 'passed_at', 'fix_commit']) {
          if (filled(v[k]) && !COMMIT_RE.test(String(v[k]))) err(file, `verify.${k} „${v[k]}" není hash commitu`);
        }
        if (filled(v.passed_at) !== filled(v.failed_at)) {
          err(file, 'verify: failed_at a passed_at se zapisují jen spolu (test selže před opravou A projde s ní)');
        }
        const allowed = filled(v.command) ? matchAllowlist(v.command, allowlist) : null;
        if (filled(v.command) && !allowed) {
          const msg = `verify.command „${v.command}" není na seznamu povolených (${cfg.allowlistFile})`;
          if (['FIXED', 'CLOSED'].includes(h.status)) err(file, msg); else warn(file, msg);
        }
        if (v.tests !== null && v.tests !== undefined && !Array.isArray(v.tests)) err(file, '`verify.tests` musí být seznam');
        verifiedByScript = filled(v.failed_at) && filled(v.passed_at) && Boolean(allowed);
        if (v.manual !== null && v.manual !== undefined) {
          if (!isObj(v.manual)) err(file, '`verify.manual` musí být mapa {kdo, kdy, na_cem, artefakt, proc_ne_test}');
          else {
            const missing = MANUAL_FIELDS.filter((k) => !filled(v.manual[k]));
            if (missing.length) err(file, `ruční ověření neúplné, chybí: ${missing.join(', ')}`);
            else verifiedManually = true;
          }
        }
      }
    }

    if (['FIXED', 'CLOSED'].includes(h.status) && !verifiedByScript && !verifiedManually) {
      err(file, `${h.status} bez ověření — chybí failed_at + passed_at z verify.mjs, ani úplné ruční ověření`);
    }

    // deployed
    const d = h.deployed;
    if (d !== null && d !== undefined) {
      if (!isObj(d)) err(file, '`deployed` musí být mapa {cil, datum, kdo}');
      else {
        const missing = DEPLOYED_FIELDS.filter((k) => !filled(d[k]));
        if (missing.length) err(file, `deployed neúplné, chybí: ${missing.join(', ')}`);
      }
    }
    if (h.status === 'CLOSED' && !isObj(d)) err(file, 'CLOSED bez `deployed` {cil, datum, kdo}');
    if (h.status === 'CLOSED' && (h.related ?? []).some((r) => kind(r) === 'cross')) {
      info(file, `CLOSED s vazbou do ${other} — celek se zavírá, až je CLOSED i druhá polovina (odsud neověřeno)`);
    }

    // terminální a migrační stavy
    if (TERMINAL_STATES.includes(h.status) && !filled(h.reason)) err(file, `${h.status} bez \`reason\``);
    if (h.status === 'DUPLICATE') {
      if (!filled(h.duplicate_of)) err(file, 'DUPLICATE bez `duplicate_of`');
      else if (h.duplicate_of === h.id) err(file, 'duplicate_of odkazuje sám na sebe');
      else if (!refExists(h.duplicate_of) && kind(h.duplicate_of) !== 'cross') err(file, `duplicate_of na neexistující ID ${h.duplicate_of}`);
      else {
        // smyčka duplicit (A→B→…→A): řetězec DUPLICATE se vrátí k tomuto nálezu
        const seen = new Set([h.id]);
        for (let cur = byId.get(h.duplicate_of); cur?.header?.status === 'DUPLICATE'; cur = byId.get(cur.header.duplicate_of)) {
          const next = cur.header.duplicate_of;
          if (seen.has(next)) { err(file, `smyčka duplicit: ${[...seen, next].join(' → ')}`); break; }
          seen.add(next);
        }
      }
    }
    if (h.status === 'UNVERIFIED' && !filled(h.legacy_id)) {
      err(file, 'UNVERIFIED jen pro migrované nálezy (s legacy_id) — nový nález do něj nesmí');
    }
  }

  // ── INBOX.md ─────────────────────────────────────────────────────────────
  const inboxRel = `${cfg.dir}/${INBOX_FILE}`;
  const inboxPath = join(findingsDir(root), INBOX_FILE);
  if (existsSync(inboxPath)) {
    const text = readFileSync(inboxPath, 'utf8');
    const idx = text.indexOf(INBOX_MARKER);
    if (idx < 0) err(inboxRel, `chybí značka \`${INBOX_MARKER}\``);
    else {
      const lines = text.slice(idx + INBOX_MARKER.length).split('\n');
      for (const line of lines) {
        if (line.trim() === '') continue;
        const m = line.match(inboxLineRe(cfg.prefix));
        if (!m) { err(inboxRel, `řádek není ve tvaru „- RRRR-MM-DD ${cfg.prefix}-### — text": ${line}`); continue; }
        if (!byId.has(m[2])) err(inboxRel, `INBOX odkazuje na ${m[2]}, soubor neexistuje`);
      }
    }
    if (typeof opts.inboxBase === 'string' && !inboxPreservesBase(opts.inboxBase, text)) {
      err(inboxRel, 'INBOX.md je jen pro přidávání — oproti základní větvi se změnil, přeuspořádal nebo smazal existující řádek');
    }
  }
  // INBOX.md je archiv (lib/inbox.mjs): jeho nepřítomnost není závada, nové repo ho nemusí mít.

  // ── Dluh proti baseline (jen varování) ───────────────────────────────────
  const counts = countByStatus(findings);
  const baseline = loadBaseline(root);
  const baseRel = `${cfg.dir}/${BASELINE_FILE}`;
  if (!baseline) {
    if (findings.length) warn(baseRel, 'baseline.json chybí — `node core/findings/bin/lint.mjs --write-baseline`');
  } else {
    if (counts.OPEN > baseline.open) warn(baseRel, `OPEN vzrostlo: ${baseline.open} → ${counts.OPEN} (dluh roste)`);
    if (counts.UNVERIFIED > (baseline.unverified ?? 0)) {
      warn(baseRel, `UNVERIFIED vzrostlo: ${baseline.unverified ?? 0} → ${counts.UNVERIFIED} (očekávané jen při migraci)`);
    }
    if (counts.OPEN < baseline.open || counts.UNVERIFIED < (baseline.unverified ?? 0)) {
      info(baseRel, `dluh klesl (OPEN ${counts.OPEN}, UNVERIFIED ${counts.UNVERIFIED}) — baseline lze snížit přes --write-baseline`);
    }
  }
  if (counts.OPEN > OPEN_SIGNAL) warn(cfg.dir, `OPEN ${counts.OPEN} > ${OPEN_SIGNAL} — signál k re-triáži, ne zákaz`);

  return { errors, warnings, infos, counts, total: findings.length };
}

/**
 * INBOX.md ze základu větve (nebo null, když ho nejde přečíst — pak se nekontroluje).
 * Základ = společný předek HEAD a `ref` (základní větev z configu), ne aktuální špička `ref`: větev, která za mastrem
 * pozadu, jinak „ztratila" řádky, které master dostal po jejím odbočení (a nic nesmazala).
 * Společný předek nejde zjistit (mělké klonování…) → špička `ref`.
 */
export function inboxOnBase(root, ref = repoConfig(root).baseRef) {
  const git = (args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  let rev = ref;
  try { rev = git(['merge-base', 'HEAD', ref]).trim() || ref; } catch { /* mělký klon: špička ref */ }
  try {
    return git(['show', `${rev}:${repoConfig(root).dir}/${INBOX_FILE}`]);
  } catch {
    return null;
  }
}

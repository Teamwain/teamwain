// Ported from <upstream> scripts/findings/import-inbox.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
//
// core/findings/import-inbox.mjs — hlášení ze zdroje → nálezy v gitu (C6 server, D98, D101 d).
//
// Neportováno (STOP issue #27): `firestoreSource` a CLI (`import-inbox.mjs` main) — čtou Firestore `tech_findings_inbox`
// přes firebase-admin = produktová integrace PM. Zdroj se předává jako rozhraní `source`
// (`listPending()`, `markImported(docId, { id })`); konkrétní zdroj je samostatné rozhodnutí.
//
// DVĚ REPA: hlášení s `area: app` patří do APP repa — nález se založí tam (`--root` APP, vlastní
// číslování `APP-###`), ne v tomto projektu. APP repo se hledá vedle (`siblings.APP` v configu) nebo přes
// `--app-root <cesta>`; není-li k dispozici, hlášení zůstane `pending` a výpis řekne proč
// (nikdy se nezaloží ve špatném repu). Ostatní oblasti jdou do tohoto projektu.
// Po `--apply`: `findings:lint`, commit, push, `findings:mirror --apply` (runbook 22).
//
// Rozhraní zdroje (`source`) — zdroj dodává volající, v testech náhrada:
//   listPending(): Promise<Array<{
//     docId, title, area, severity?, body?, related?, createdAt (ISO), actionId?, reporterType?
//   }>>
//   markImported(docId, { id }): Promise<void>
//
// Pořadí je záměrné: NEJDŘÍV soubor v repu, POTOM značka ve zdroji. Když spadne
// značení, příští běh by hlášení importoval znovu — proto se hlášení pozná podle
// `source: "admin:<docId>"` a podruhé se nezaloží (idempotence bez druhé databáze).
//
// 🔴 BEZ OSOBNÍCH ÚDAJŮ (D101 d): hlášení nenese uid ani jméno; do nálezu jde jen
// `actionId` (kdo hlásil, řekne audit). Hlášení s e-mailem nebo telefonem v textu
// se NEPŘEVEZME — zůstane `pending` a výpis řekne proč (server je odmítá už na vstupu,
// tohle je druhá pojistka pro cokoli, co do fronty přišlo jinudy).

import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { projectRoot } from '#core/config/index.mjs';
import { findingsRel, loadFindings, repoConfig, SEVERITIES } from './lib/model.mjs';
import { personalDataKind } from './lib/personal.mjs';
import { addFinding } from './add.mjs';

export const SOURCE_PREFIX = 'admin:';

/** Text nálezu z hlášení — odkaz na audit místo reportéra. */
export function reportBody(r) {
  const who = r.reporterType === 'agent' ? 'agent' : 'člověk';
  const head = `Nahlášeno z adminu (${who}) ${r.createdAt}${r.actionId ? `, audit \`${r.actionId}\`` : ''}.`;
  const text = String(r.body ?? '').trim();
  return text ? `${head}\n\n${text}` : head;
}

/** Kořen APP repa vedle `root` (podle configu), nebo null, když tam evidence není. */
export function findAppRoot(root) {
  const rel = repoConfig(root).siblings.APP;
  if (!rel) return null;
  const dir = resolve(root, rel);
  return existsSync(join(dir, findingsRel(dir))) ? dir : null;
}

/**
 * @param {{ source: object, root?: string, appRoot?: string|null, dryRun?: boolean, log?: Function }} p
 *   `appRoot`: undefined = najít vedle, null = APP není (hlášení `area: app` zůstanou pending)
 * @returns {Promise<{ created: Array<{docId, id}>, skipped: Array<{docId, reason}> }>}
 */
export async function importInbox({ source, root = projectRoot(), appRoot, dryRun = false, log = () => {} }) {
  if (!source || typeof source.listPending !== 'function' || typeof source.markImported !== 'function') {
    throw new Error('source musí mít listPending() a markImported(docId, info)');
  }
  const app = appRoot === undefined ? findAppRoot(root) : appRoot;
  const fromAdmin = (r) => loadFindings(r)
    .filter((f) => typeof f.header?.source === 'string' && f.header.source.startsWith(SOURCE_PREFIX))
    .map((f) => [f.header.source.slice(SOURCE_PREFIX.length), f.header.id]);
  // idempotence přes obě repa: hlášení už importované kdekoli se podruhé nezaloží
  const already = new Map([...fromAdmin(root), ...(app ? fromAdmin(app) : [])]);
  const created = [];
  const skipped = [];
  for (const r of await source.listPending()) {
    if (already.has(r.docId)) {
      // soubor už je, jen značka ve zdroji chyběla → doznačit, nezakládat znovu
      if (!dryRun) await source.markImported(r.docId, { id: already.get(r.docId) });
      skipped.push({ docId: r.docId, reason: `už importováno jako ${already.get(r.docId)}` });
      continue;
    }
    const target = r.area === 'app' ? app : root;
    if (!target) {
      skipped.push({ docId: r.docId, reason: 'oblast app patří do APP repa, které tu není (sibling `APP` v configu bez evidence) — zůstává pending' });
      continue;
    }
    const personal = personalDataKind(r.title) ?? personalDataKind(r.body);
    if (personal) {
      skipped.push({ docId: r.docId, reason: `osobní údaj (${personal}) — nepřevzato, zůstává pending; opravte nebo smažte ho ve zdroji hlášení` });
      continue;
    }
    if (dryRun) { created.push({ docId: r.docId, id: `(dry-run, ${repoConfig(target).prefix})`, title: r.title }); continue; }
    const { id } = addFinding(target, {
      title: r.title,
      area: r.area,
      // Hlášení z adminu závažnost znát nemusí; P2 je výchozí a triáž ji upraví.
      severity: SEVERITIES.includes(r.severity) ? r.severity : 'P2',
      source: `${SOURCE_PREFIX}${r.docId}`,
      related: Array.isArray(r.related) ? r.related : [],
      body: reportBody(r),
    }, { date: String(r.createdAt).slice(0, 10) });
    await source.markImported(r.docId, { id });
    created.push({ docId: r.docId, id, title: r.title });
    log(`  + ${id} ← ${r.docId}`);
  }
  return { created, skipped };
}

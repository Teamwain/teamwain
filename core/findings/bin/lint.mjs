#!/usr/bin/env node
// Ported from <upstream> scripts/findings/lint.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// core/findings/bin/lint.mjs — CLI of the findings lint (checks live in ../lint.mjs).
//   node core/findings/bin/lint.mjs [--json] [--write-baseline] [--root <dir>]
// Exit 0 clean · 1 broken record · 2 the lint itself failed (must not be taken as a record error).

import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BASELINE_FILE, findingsDir, repoConfig } from '../lib/model.mjs';
import { parseArgs, rootFrom } from '../lib/args.mjs';
import { inboxOnBase, lintRepo } from '../lint.mjs';

function main() {
  const args = parseArgs(process.argv.slice(2));
  const root = rootFrom(args);
  const base = inboxOnBase(root);
  const res = lintRepo(root, { inboxBase: base });

  if (args['write-baseline'] === true) {
    const p = join(findingsDir(root), BASELINE_FILE);
    const data = {
      open: res.counts.OPEN,
      unverified: res.counts.UNVERIFIED,
      updated: new Date().toISOString().slice(0, 10),
      note: 'Počty z lint.mjs --write-baseline. Růst = varování, ne chyba (D98 e).',
    };
    writeFileSync(p, `${JSON.stringify(data, null, 2)}\n`);
    console.log(`baseline zapsána: OPEN ${data.open}, UNVERIFIED ${data.unverified}`);
  }

  if (args.json === true) {
    console.log(JSON.stringify(res, null, 2));
  } else {
    for (const e of res.errors) console.error(`  ❌ ${e.file}: ${e.msg}`);
    for (const w of res.warnings) console.log(`  ⚠️  ${w.file}: ${w.msg}`);
    for (const i of res.infos) console.log(`  ℹ️  ${i.file}: ${i.msg}`);
    const c = res.counts;
    console.log(
      `findings:lint (${repoConfig(root).prefix}) — ${res.total} nálezů | INBOX ${c.INBOX} · OPEN ${c.OPEN} · FIXED ${c.FIXED} · CLOSED ${c.CLOSED}`
      + ` · UNVERIFIED ${c.UNVERIFIED} · uzavřeno bez opravy ${c.WONTFIX + c.DUPLICATE + c['NOT-A-BUG']}`
      + ` | chyby ${res.errors.length}, varování ${res.warnings.length}`
      + (base === null ? ' | INBOX append-only: bez základní větve, nekontrolováno' : ''),
    );
  }
  process.exit(res.errors.length ? 1 : 0);
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  // Exit 1 = rozbitý záznam (blokuje). Exit 2 = lint sám selhal (rozbitý config, chybí git…) —
  // volající (pre-push) ho nesmí brát jako důvod blokovat push.
  try {
    main();
  } catch (err) {
    console.error(`❌ findings:lint selhal (ne chyba záznamu): ${err.message}`);
    process.exit(2);
  }
}

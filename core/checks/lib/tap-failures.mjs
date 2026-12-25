// Ported from <upstream> scripts/lib/tapFailures.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// scripts/lib/tapFailures.mjs — z TAP výstupu `node --test` vytáhne bloky neúspěšných testů.
//
// PROČ (GATE-PARITY-1, log kapitána #21, běh 38115575078): brána při chybě vypsala jen posledních 25 řádků
// výstupu. U `node --test` je to souhrn (`# fail 1`) bez jména testu — „release train tools“ spadlo
// 1 ze 130 a z logu nešlo poznat které. Proto se vypisují bloky `not ok N - <název>` včetně YAML
// (error, expected/actual, location), které k nim TAP přidává.

const NOT_OK = /^(\s*)not ok \d+\b/;
const MAX_LINES_DEFAULT = 150;

/**
 * @param {string} out        celý výstup `node --test --test-reporter=tap`
 * @param {number} maxLines   strop řádků výpisu (výchozí 150)
 * @returns {{ lines: string[], count: number, omitted: number }}
 *   lines = řádky bloků (bez ořezu o odsazení), count = počet neúspěšných testů, omitted = řádků nad strop
 */
export function extractTapFailures(out, maxLines = MAX_LINES_DEFAULT) {
  const src = String(out).split('\n');
  const all = [];
  let count = 0;
  for (let i = 0; i < src.length; i++) {
    const m = NOT_OK.exec(src[i]);
    if (!m) continue;
    // `not ok … # SKIP/TODO` není selhání (TAP): přeskočit.
    if (/#\s*(SKIP|TODO)\b/i.test(src[i])) continue;
    count++;
    all.push(src[i].trimEnd());
    // YAML blok = následující řádky odsazené HLUBŠÍ než `not ok`; končí prvním řádkem s odsazením <= odsazení `not ok`.
    const base = m[1].length;
    // Prázdný řádek UVNITŘ bloku (`error: |-` s víceřádkovou zprávou) blok neukončuje.
    let last = i;
    for (let j = i + 1; j < src.length; j++) {
      if (src[j].trim() === '') continue;
      if (/^(\s*)/.exec(src[j])[1].length <= base) break;
      for (let k = last + 1; k <= j; k++) all.push(src[k].trimEnd());
      last = j;
    }
    i = last;
  }
  const omitted = Math.max(0, all.length - maxLines);
  return { lines: all.slice(0, maxLines), count, omitted };
}

/**
 * Text pro výpis selhání kontroly. Pro `node --test` nejdřív bloky `not ok` (název + chyba), pak konec výstupu
 * (souhrn `# fail N`). Když žádný `not ok` není (spadl samotný spuštěč, syntaktická chyba), vrací null → volající
 * použije obvyklý konec výstupu.
 */
export function formatTapFailure(out, { maxLines = MAX_LINES_DEFAULT, tail = 10 } = {}) {
  const { lines, count, omitted } = extractTapFailures(out, maxLines);
  if (count === 0) return null;
  const parts = [`neúspěšných testů: ${count}`, ...lines];
  if (omitted > 0) parts.push(`… (dalších ${omitted} řádků bloků vynecháno, strop ${maxLines})`);
  const rest = String(out).split('\n').filter((l) => l.trim() !== '').slice(-tail);
  parts.push('── konec výstupu ──', ...rest);
  return parts.join('\n');
}

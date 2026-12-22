// Ported from <upstream> scripts/ops/lib/gh-contents.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// gh-contents.mjs — VETO-JADRO-ZUZENI-R1 (#1326): obsah souborů na revizi přes GitHub contents API + čtečka pro classifyRisk.
// Přesunuto z prompt-queue.mjs, aby démon podpisu netáhl graf Dispečera. Žádné importy (jen globální Buffer).
// queue-commands.mjs a bin/prompt-queue.mjs obě funkce re-exportují (volající beze změny).

/**
 * Obsah souborů na dané revizi (GitHub contents API). 404 = soubor tam není (null); jiná chyba se uloží jako Error a čtečka ji vyhodí,
 * takže `classifyRisk` vrátí B (fail closed). SEC-GATE-1: riziko podle OBSAHU hlavy PR, ne podle pracovního stromu.
 */
export async function loadContents(client, paths, ref) {
  const out = new Map();
  for (const f of paths) {
    if (typeof ref !== 'string' || ref === '') { out.set(f, new Error('chybí SHA revize')); continue; }
    try {
      const r = await client.raw('GET', `/contents/${f.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(ref)}`);
      if (r.status === 404) out.set(f, null);
      else if (!r.ok) out.set(f, new Error(`contents API: HTTP ${r.status}`));
      else if (r.data?.encoding === 'base64' && typeof r.data.content === 'string') out.set(f, Buffer.from(r.data.content, 'base64').toString('utf8'));
      else out.set(f, new Error('contents API: obsah nejde přečíst (příliš velký soubor nebo složka)'));
    } catch (err) {
      out.set(f, err instanceof Error ? err : new Error(String(err)));
    }
  }
  return out;
}

/** Čtečka pro `classifyRisk` nad načtenou mapou; nenačtený soubor nebo uložená chyba = výjimka (→ B). */
export const readerOf = (map) => (f) => {
  if (!map.has(f)) throw new Error('obsah souboru nebyl načten');
  const v = map.get(f);
  if (v instanceof Error) throw v;
  return v;
};

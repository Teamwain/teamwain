// Ported from <upstream> scripts/findings/lib/inbox.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// scripts/findings/lib/inbox.mjs — tvar INBOX.md (C6, D98).
//
// INBOX.md je ARCHIV hlášení z doby, kdy se do něj řádky přidávaly (WEB-004 … WEB-156). Nové hlášení se
// do něj NEPŘIDÁVÁ: společný soubor, do jehož konce píše každý PR s nálezem, dělal u kapitána konflikt
// vždy, když se dva takové PR sloučily po sobě (GitHub `update-branch` nezná `merge=union` z .gitattributes).
// Fronta nezatříděných hlášení je odvozená ze souborů `WEB-###.md` se stavem INBOX (`npm run findings:status`).
// Lint dál hlídá tvar řádků a to, že se nic existujícího neztratilo proti základní větvi
// (viz `inboxPreservesBase`) — starší větev, která řádek ještě přidala, tedy projde.

export const INBOX_MARKER = '<!-- ZÁZNAMY POD TÍMTO ŘÁDKEM — JEN PŘIDÁVAT -->';

/** Řádek INBOX.md pro libovolný prefix repa (`WEB`, `APP`). */
export const inboxLineRe = (prefix) => new RegExp(String.raw`^- (\d{4}-\d{2}-\d{2}) (${prefix}-\d{3}) — (.+)$`);

/**
 * Zachovává `text` všechny řádky základní verze (`base`) a ve stejném pořadí? Řádky navíc (i uprostřed) jsou
 * v pořádku. Přísnější než nic, volnější než `text.startsWith(base)`: ten selže, jakmile do základní větve
 * přibude řádek, který větev ještě nemá, i když se nic nesmazalo ani nezměnilo (dvě PR přidávající řádek).
 */
export function inboxPreservesBase(base, text) {
  if (String(base) === '') return true;
  const have = String(text).split('\n');
  let i = 0;
  for (const line of String(base).split('\n')) {
    while (i < have.length && have[i] !== line) i++;
    if (i >= have.length) return false;
    i++;
  }
  return true;
}

// Ported from <upstream> scripts/findings/lib/personal.mjs @ 9e9928a761237dd9cd9611c59687ae68c0bf097c (UPSTREAM.md)
// scripts/findings/lib/personal.mjs — osobní údaje v nálezech (C6 server, D101 d).
//
// Nálezy jsou v commitovaném repu a zrcadlí se do adminu — e-mail ani telefon
// v nich nemají co dělat. Lint to blokuje, `import-inbox` hlášení s nimi
// nepřevezme (zůstane `pending` s důvodem).
//
// 🔴 The same patterns exist in the product server code that accepts reports (`hasPersonalData`).
// Both have a self-test on the same examples; change both together.

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/;
/** Mezinárodní `+420 777 123 456` / `+420777123456`, nebo český zápis `777 123 456`. */
const PHONE_RE = /(?:\+\d{1,3}[ ]?\d{3}[ ]?\d{3}[ ]?\d{3}(?!\d))|(?:(?<!\d)\d{3} \d{3} \d{3}(?!\d))/;

/** Vrací druh prvního nalezeného osobního údaje ('e-mail' | 'telefon'), nebo null. */
export function personalDataKind(text) {
  const s = String(text ?? '');
  if (EMAIL_RE.test(s)) return 'e-mail';
  if (PHONE_RE.test(s)) return 'telefon';
  return null;
}

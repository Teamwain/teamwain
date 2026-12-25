// Does the gate that runs right now know "Close all apps for people"? (T92m, #1012). An older gate lets people in whatever the button says, and it cannot say so itself.
// So the gate that knows leaves a proof after its answers, and the page says "closed" only with a fresh one. After a return to an older gate the proof grows old.

/** What a gate must know to be believed. Raise it when an older gate would again let in somebody it should not. */
const GATE_VERSION = 1;
const WRITE_EVERY_MS = 30_000; // per answer (yes / no): the first "no" after closing is written at once
/** How long a proof holds; the page says it. */
export const PROOF_MINUTES = 10;
const FRESH_MS = PROOF_MINUTES * 60_000;
const SKEW_MS = 60_000;

const written = new Map(); // answer -> when; only spares writes, nothing is decided by it

async function write(db, now) {
  try {
    await db.prepare('INSERT INTO gate_proof (id, version, at) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET version = excluded.version, at = excluded.at')
      .bind(GATE_VERSION, new Date(now).toISOString()).run();
  } catch { console.log(JSON.stringify({ event: 'proof-not-written' })); }
}

/** Called when the answer is ready. Runs behind it (`waitUntil`) and never throws: a proof that cannot be written must not change or delay a decision. */
export function leaveProof(ctx, db, answer) {
  const now = Date.now();
  if (now - (written.get(answer) ?? -Infinity) < WRITE_EVERY_MS) return;
  written.set(answer, now);
  try { ctx.waitUntil(write(db, now)); } catch { /* the page then says "cannot be confirmed" */ }
}

/** -> time of the proof, or null = not proven: none, an older gate, too old, or from before `since` (when the apps were closed). Never throws. */
export async function readProof(db, since) {
  try {
    const { version, at } = await db.prepare('SELECT version, at FROM gate_proof').first();
    const age = Date.now() - Date.parse(at);
    const proven = version >= GATE_VERSION && age <= FRESH_MS && age >= -SKEW_MS && (!since || Date.parse(at) >= Date.parse(since));
    return proven ? at : null;
  } catch { return null; }
}

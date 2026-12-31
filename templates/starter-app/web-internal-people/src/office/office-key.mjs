// The key with which the office proves to Microsoft who it is (T103e, #1203). Another one than the key of the gate: a token signed for one is worth nothing for the other.
// The private part is sealed in the database (seal.mjs), so a copy of the database alone cannot pretend to be the office. The gate publishes only the public part and cannot open the other one.
import { newKey, publicPart, signWith } from '../signing-key.mjs';
import { open, seal } from './seal.mjs';

const PURPOSE = 'microsoft', read = (db) => db.prepare('SELECT private_jwk FROM office_key WHERE id = 1').first();
export async function signOffice({ db, env }, payload) {
  const old = await read(db);
  if (old) try { return await signWith(JSON.parse(await open(env, old.private_jwk, PURPOSE)), payload); } catch (e) { if (e.name !== 'OtherSeal') throw e; } // nobody can open it any more: a new one takes its place, Microsoft reads the public part from the gate
  const made = await newKey();
  await db.prepare('INSERT INTO office_key (id, public_jwk, private_jwk) VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE SET public_jwk = excluded.public_jwk, private_jwk = excluded.private_jwk WHERE private_jwk = ?').bind(JSON.stringify(await publicPart(made)), await seal(env, JSON.stringify(made), PURPOSE), old?.private_jwk ?? '').run();
  return signWith(JSON.parse(await open(env, (await read(db)).private_jwk, PURPOSE)), payload);
}
/** What the gate says to Microsoft; empty until the first connection. */
export async function officeKeys(db) { const row = await db.prepare('SELECT public_jwk FROM office_key WHERE id = 1').first(); return { keys: row ? [JSON.parse(row.public_jwk)] : [] }; }

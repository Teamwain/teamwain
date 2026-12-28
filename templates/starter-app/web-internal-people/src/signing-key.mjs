// The key that signs the answers to the gate (T84b, #811). Made by the Worker on its first start and kept in the company's database; nobody enters it.
// The private part never leaves this file: no answer, no log.
const ALG = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
const b64url = (data) => btoa(Array.from(new Uint8Array(data), (b) => String.fromCharCode(b)).join('')).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const encode = (value) => new TextEncoder().encode(value);

const kidOf = async (jwk) => b64url(await crypto.subtle.digest('SHA-256', encode(jwk.n)));
export async function newKey() {
  const pair = await crypto.subtle.generateKey({ ...ALG, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify']);
  return crypto.subtle.exportKey('jwk', pair.privateKey);
}
/** Public part only, field by field: a new field of the stored key can never slip out. */
export const publicPart = async (jwk) => ({ kid: await kidOf(jwk), kty: 'RSA', alg: 'RS256', use: 'sig', n: jwk.n, e: jwk.e });
export async function signWith(jwk, payload) {
  const key = await crypto.subtle.importKey('jwk', jwk, ALG, false, ['sign']);
  const text = [{ alg: 'RS256', typ: 'JWT', kid: await kidOf(jwk) }, payload].map((part) => b64url(encode(JSON.stringify(part)))).join('.');
  return `${text}.${b64url(await crypto.subtle.sign(ALG.name, key, encode(text)))}`;
}

const read = async (db) => (await db.prepare('SELECT private_jwk FROM signing_key WHERE id = 1').first())?.private_jwk;
/** The one stored key of the gate. When two first starts meet, the first write wins and both use what is stored. */
async function storedKey(db) {
  let text = await read(db);
  if (!text) {
    await db.prepare('INSERT INTO signing_key (id, private_jwk) VALUES (1, ?) ON CONFLICT DO NOTHING').bind(JSON.stringify(await newKey())).run();
    text = await read(db);
  }
  return JSON.parse(text);
}
export const publicKeys = async (db) => ({ keys: [await publicPart(await storedKey(db))] });
export const signJwt = async (db, payload) => signWith(await storedKey(db), payload);

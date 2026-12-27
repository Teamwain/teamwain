// The key that signs the answers to the gate (T84b, #811). Made by the Worker on its first start and kept in the company's database; nobody enters it.
// The private part never leaves this file: no answer, no log.
const ALG = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
const b64url = (data) => btoa(Array.from(new Uint8Array(data), (b) => String.fromCharCode(b)).join('')).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
const encode = (value) => new TextEncoder().encode(value);

const read = async (db) => (await db.prepare('SELECT private_jwk FROM signing_key WHERE id = 1').first())?.private_jwk;

/** The one stored key. When two first starts meet, the first write wins and both use what is stored. */
async function storedKey(db) {
  let text = await read(db);
  if (!text) {
    const pair = await crypto.subtle.generateKey({ ...ALG, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify']);
    const made = JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey));
    await db.prepare('INSERT INTO signing_key (id, private_jwk) VALUES (1, ?) ON CONFLICT DO NOTHING').bind(made).run();
    text = await read(db);
  }
  const jwk = JSON.parse(text);
  const kid = b64url(await crypto.subtle.digest('SHA-256', encode(jwk.n)));
  return { jwk, kid };
}

/** Public part only, field by field: a new field of the stored key can never slip out. */
export async function publicKeys(db) {
  const { jwk, kid } = await storedKey(db);
  return { keys: [{ kid, kty: 'RSA', alg: 'RS256', use: 'sig', n: jwk.n, e: jwk.e }] };
}

export async function signJwt(db, payload) {
  const { jwk, kid } = await storedKey(db);
  const key = await crypto.subtle.importKey('jwk', jwk, ALG, false, ['sign']);
  const text = [{ alg: 'RS256', typ: 'JWT', kid }, payload].map((part) => b64url(encode(JSON.stringify(part)))).join('.');
  return `${text}.${b64url(await crypto.subtle.sign(ALG.name, key, encode(text)))}`;
}

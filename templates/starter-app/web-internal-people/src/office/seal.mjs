// Seals a key before it is written into the database (T103f, #1203). What opens it is a secret of the Workers (`OFFICE_SEAL`), so a copy of the database alone is worth nothing.
const b64 = (b) => btoa(Array.from(new Uint8Array(b), (c) => String.fromCharCode(c)).join('')), bytes = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function keyOf(env) {
  if (typeof env.OFFICE_SEAL !== 'string' || env.OFFICE_SEAL.length < 32) throw Object.assign(new Error('no seal'), { name: 'NoSeal' });
  return crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', new TextEncoder().encode(env.OFFICE_SEAL)), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
/** `purpose` is bound to the text: a sealed key of one thing cannot be put in the place of another. */
export async function seal(env, text, purpose) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return `${b64(iv)}.${b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(purpose) }, await keyOf(env), new TextEncoder().encode(text)))}`;
}
export async function open(env, sealed, purpose) {
  const [iv, data] = sealed.split('.').map(bytes);
  const key = await keyOf(env);
  try { return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(purpose) }, key, data)); } catch { throw Object.assign(new Error('another seal'), { name: 'OtherSeal' }); } // OFFICE_SEAL was changed since
}

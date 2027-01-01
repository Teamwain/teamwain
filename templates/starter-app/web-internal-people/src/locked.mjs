// The "Locked" page (T84b, #811): the only thing a request without access gets. The same answer for every reason but two: a person who may enter
// learns that all apps are closed now (T92m, #1012) or that this one is stopped (T120, #1263); nobody else does. Byte for byte the same in web-internal and web-internal-people.
const TEXTS = {
  cs: ['Zamčeno', 'Sem smí jen lidé, které přidal správce.', 'Nepřišel kód? Požádejte správce o přidání.'],
  en: ['Locked', 'Only people added by the administrator can get in.', 'No code arrived? Ask the administrator to add you.'],
  de: ['Gesperrt', 'Hier dürfen nur Personen hinein, die der Administrator hinzugefügt hat.', 'Kein Code angekommen? Bitten Sie den Administrator, Sie hinzuzufügen.'],
};

const CLOSED = {
  cs: ['Appky firmy jsou teď zavřené', 'Zavřel je správce, váš přístup zůstává.', 'Až je znovu otevře, dostanete se sem jako dřív.'],
  en: ['The apps of the company are closed now', 'The administrator closed them, you keep your access.', 'Once they are open again, you get in as before.'],
  de: ['Die Apps der Firma sind jetzt geschlossen', 'Der Administrator hat sie geschlossen, Ihr Zugriff bleibt bestehen.', 'Sobald sie wieder offen sind, kommen Sie wie bisher hinein.'],
};
const STOPPED = {
  cs: ['Appka je teď zastavená', 'Zastavil ji správce, váš přístup zůstává.', 'Až ji znovu spustí, dostanete se sem jako dřív.'],
  en: ['The app is stopped now', 'The administrator stopped it, you keep your access.', 'Once it runs again, you get in as before.'],
  de: ['Die App ist jetzt angehalten', 'Der Administrator hat sie angehalten, Ihr Zugriff bleibt bestehen.', 'Sobald sie wieder läuft, kommen Sie wie bisher hinein.'],
};
export const APPS_CLOSED = 'apps-closed', APP_STOPPED = 'app-stopped';
const SAID = new Map([[APPS_CLOSED, CLOSED], [APP_STOPPED, STOPPED]]);

/** The look of the page. No file, no name and no colour of a company; the policy lets in exactly this text, so change both (a test keeps them together). */
const STYLE = 'body{max-width:34rem;margin:15vh auto;padding:0 1.25rem;font:1.0625rem/1.6 system-ui,sans-serif}h1{font-size:1.75rem;line-height:1.2}:root{color-scheme:light dark}';
const STYLE_HASH = 'sha256-qno/NDRop9OE9fEsK3/W8qKkfXRKi9E3Qj9TSnAbrv8=';

/** First supported language of the browser, else English. */
export function pickLang(request) {
  const wanted = (request.headers.get('Accept-Language') ?? '').split(',').map((l) => l.trim().slice(0, 2).toLowerCase());
  return wanted.find((l) => Object.hasOwn(TEXTS, l)) ?? 'en';
}

/** On EVERY answer of a lock, errors and redirects too (T84k, #858). All apps of a company are one "site" for the browser (`*.<company>.workers.dev`), so it sends the
 *  sign-in cookie along when the page of another app loads a file from here; `same-origin` makes it throw the answer away. `same-site` would not be enough. */
const SEAL = {
  'Cache-Control': 'no-store', // company data stay in no cache: a removed person has nothing left to open
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
};
export function sealed(res) {
  const out = new Response(res.body, res);
  for (const [name, value] of Object.entries(SEAL)) out.headers.set(name, value);
  return out;
}

/** `reason` goes to the log, those in SAID also change the text: a fixed word, never a name, an e-mail or a token. */
export function lockedResponse(request, reason) {
  console.log(JSON.stringify({ event: 'locked', reason }));
  const lang = pickLang(request);
  const [title, who, code] = (SAID.get(reason) ?? TEXTS)[lang];
  const body = `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><style>${STYLE}</style><h1>${title}</h1><p>${who}</p><p>${code}</p></html>`;
  return new Response(body, { status: 403, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': `default-src 'none'; style-src '${STYLE_HASH}'; frame-ancestors 'none'`, 'X-Content-Type-Options': 'nosniff' } });
}

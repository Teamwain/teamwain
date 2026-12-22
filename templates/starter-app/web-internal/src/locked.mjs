// The "Locked" page (T84b, #811): the only thing a request without access gets. The same answer for every reason; byte for byte the same in web-internal and web-internal-people.
const TEXTS = {
  cs: ['Zamčeno', 'Sem smí jen lidé, které přidal správce.', 'Nepřišel kód? Požádej správce o přidání.'],
  en: ['Locked', 'Only people added by the administrator can get in.', 'No code arrived? Ask the administrator to add you.'],
  de: ['Gesperrt', 'Hier dürfen nur Personen hinein, die der Administrator hinzugefügt hat.', 'Kein Code angekommen? Bitte den Administrator, dich hinzuzufügen.'],
};

/** First supported language of the browser, else English. */
export function pickLang(request) {
  const wanted = (request.headers.get('Accept-Language') ?? '').split(',').map((l) => l.trim().slice(0, 2).toLowerCase());
  return wanted.find((l) => Object.hasOwn(TEXTS, l)) ?? 'en';
}

/** `reason` goes to the log only: a fixed word, never a name, an e-mail or a token. */
export function lockedResponse(request, reason) {
  console.log(JSON.stringify({ event: 'locked', reason }));
  const lang = pickLang(request);
  const [title, who, code] = TEXTS[lang];
  const body = `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><h1>${title}</h1><p>${who}</p><p>${code}</p></html>`;
  return new Response(body, { status: 403, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'", 'X-Content-Type-Options': 'nosniff' } });
}

// UI texts (en, cs, de). Only the UI layer uses them; src/core knows no language.
export type Lang = 'en' | 'cs' | 'de';
export const LANGS: readonly Lang[] = ['en', 'cs', 'de'];

export const TEXTS = {
  en: { pay: 'Pay', thanks: 'Thank you!', thanksHint: 'Your payment went through. A receipt comes by e-mail from Stripe.', title: 'My list', placeholder: 'Add something…', add: 'Add', remove: 'Remove', open: (n: number) => `${n} open`, empty: 'Nothing here yet.', errorTitle: 'Something went wrong', errorHint: 'The app hit an unexpected problem. You can send a short technical report; it contains no personal data.', report: 'Report the error', reportMissing: 'Tell the person who made this app that the error happened.', dismiss: 'Close' },
  cs: { pay: 'Zaplatit', thanks: 'Děkujeme!', thanksHint: 'Platba proběhla. Potvrzení vám pošle Stripe e-mailem.', title: 'Můj seznam', placeholder: 'Přidej něco…', add: 'Přidat', remove: 'Smazat', open: (n: number) => `Otevřeno: ${n}`, empty: 'Zatím tu nic není.', errorTitle: 'Něco se pokazilo', errorHint: 'Appka narazila na nečekaný problém. Můžeš poslat krátké technické hlášení; neobsahuje žádné osobní údaje.', report: 'Nahlásit chybu', reportMissing: 'Dej vědět tomu, kdo appku vytvořil, že se chyba stala.', dismiss: 'Zavřít' },
  de: { pay: 'Bezahlen', thanks: 'Danke!', thanksHint: 'Die Zahlung ist durchgegangen. Eine Quittung kommt per E-Mail von Stripe.', title: 'Meine Liste', placeholder: 'Etwas hinzufügen…', add: 'Hinzufügen', remove: 'Löschen', open: (n: number) => `${n} offen`, empty: 'Noch nichts da.', errorTitle: 'Etwas ist schiefgelaufen', errorHint: 'Die App hatte ein unerwartetes Problem. Du kannst einen kurzen technischen Bericht senden; er enthält keine persönlichen Daten.', report: 'Fehler melden', reportMissing: 'Sag der Person, die diese App gemacht hat, dass der Fehler aufgetreten ist.', dismiss: 'Schließen' },
} as const;

/** First supported language of the device's list (for example "cs-CZ"), else English. */
export const pickLang = (preferred: readonly string[]): Lang => {
  for (const p of preferred) { const l = p.slice(0, 2).toLowerCase(); if ((LANGS as readonly string[]).includes(l)) return l as Lang; }
  return 'en';
};

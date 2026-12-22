// Texts of the "add to home screen" hint (en, cs, de). Kept apart from texts.ts and import-free on purpose: a repeated install adds only the missing files to an older project, so these must compile next to its old ones.
export const INSTALL_TEXTS = {
  en: { title: 'Put the app on your home screen', button: 'Add to home screen', iosShare: 'In Safari, tap Share (it may be under the ⋯ button).', iosAdd: 'Scroll down, choose “Add to Home Screen”, then tap “Add”.', close: 'Close' },
  cs: { title: 'Ulož si appku na plochu', button: 'Přidat na plochu', iosShare: 'V Safari klepni na Sdílet (může být pod tlačítkem ⋯).', iosAdd: 'Sjeď níž, vyber „Přidat na plochu“ a potvrď „Přidat“.', close: 'Zavřít' },
  de: { title: 'Lege die App auf den Home-Bildschirm', button: 'Zum Home-Bildschirm', iosShare: 'Tippe in Safari auf „Teilen“ (eventuell unter ⋯).', iosAdd: 'Scrolle nach unten, wähle „Zum Home-Bildschirm“ und tippe auf „Hinzufügen“.', close: 'Schließen' },
} as const;

/** First supported language of the browser's list, else English. */
export const installTexts = (preferred: readonly string[]) => {
  for (const p of preferred) { const l = p.slice(0, 2).toLowerCase(); if (l === 'en' || l === 'cs' || l === 'de') return INSTALL_TEXTS[l]; }
  return INSTALL_TEXTS.en;
};

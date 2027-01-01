# __APP_NAME__

Eine kleine Web-App (PWA): per Link öffnen, zum Home-Bildschirm hinzufügen, und nach dem ersten Besuch funktioniert sie auch ohne Internet.

- `src/core/` — die Logik (ohne Browser und Framework), mit eigenen Tests: `npm test`
- `src/ui/` — was Sie sehen (Preact); die einzige Stelle, die den Browser anfassen
- `public/manifest.webmanifest` und `public/sw.js` — Installation auf dem Home-Bildschirm und Offline-Modus
- `npm run check:manifest` — prüft, ob sich die App installieren lässt (Symbole, Farben, Service Worker)
- `npm run dev` zum Ausprobieren, `npm run build` zum Bauen
- **Wo die Daten sind:** im Browser jeder Person. Unter der Adresse `<Besitzer>.github.io` teilen sich alle Ihre Apps und jede Vorschau einer Änderung (`/preview/pr-7/`, Code, den noch niemand freigegeben hat) diesen Speicher: Sie können ihn lesen, ändern und verschicken. `APP` in `src/core/storage.ts` hält nur die Listen auseinander. Echte sensible Daten gehören nur in eine App auf [eigener Domain](https://github.com/teamwain/teamwain/blob/main/docs/domena.md#deutsch) mit ausgeschalteten Vorschauen (`"app": { "previews": false }` in `teamwain.config.json`). Ruft die App einen anderen Dienst auf, arbeitet eine Vorschau mit echten Daten.
- Fehler: Ein unbehandelter Fehler zeigt eine Meldung mit der Schaltfläche **Fehler melden** (vorausgefülltes GitHub-Issue, die App sendet selbst nichts). `REPORT_REPO` in `src/ui/config.ts` setzen
- Zahlungen: setzen Sie `PAYMENT_LINK` in `src/ui/config.ts` auf einen Stripe Payment Link, dann erscheint ein **Bezahlen**-Knopf (ohne Server und geheimen Schlüssel; siehe [docs/platby.md](https://github.com/teamwain/teamwain/blob/main/docs/platby.md#deutsch)).
- Schaltfläche „Ich will eine Änderung“: Ein kleiner schwebender Link in der Ecke öffnet ein vorausgefülltes GitHub-Issue-Formular (Idee, Label `teamwain:idea`) mit Seitenadresse und Fenstergröße; die Fabrik baut es dann. Die App sendet nichts, kein Token. Besucher ohne Zugriff auf das Repository können das Formular nicht abschicken, darum lässt sich die Schaltfläche ausblenden: `FEEDBACK_BUTTON = false` in `src/ui/config.ts` (Fabrik-Einstellung `app.feedbackButton: false`). Braucht `REPORT_REPO` oder GitHub Pages, wie die Fehlermeldungen.

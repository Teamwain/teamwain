# __APP_NAME__

A small web app (PWA): open it from a link, add it to the home screen, and it keeps working without internet after the first visit.

- `src/core/` — the logic (no browser, no framework); it has its own tests: `npm test`
- `src/ui/` — what you see (Preact); the only place that touches the browser
- `public/manifest.webmanifest` and `public/sw.js` — installation on the home screen and offline mode
- `npm run check:manifest` — checks that the app is installable (icons, colours, service worker)
- `npm run dev` to try it, `npm run build` to build it
- Errors: an unhandled error shows a message with a **Report the error** button (prefilled GitHub issue, nothing is sent by the app). Set `REPORT_REPO` in `src/ui/config.ts`.
- Payments: set `PAYMENT_LINK` in `src/ui/config.ts` to a Stripe Payment Link to show a **Pay** button (no server, no secret key; see `docs/platby.md`).
- "I want a change" button: a small floating link in the corner opens a prefilled GitHub issue form (idea, label `teamwain:idea`) with the page and window size; the factory then builds it. Nothing is sent by the app, no token. Visitors without access to the repository cannot submit the form, so set `FEEDBACK_BUTTON = false` in `src/ui/config.ts` (factory setting `app.feedbackButton: false`) to hide it. Needs `REPORT_REPO` or GitHub Pages, like error reports.

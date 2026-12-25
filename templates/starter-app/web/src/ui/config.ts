// Where error reports go. Leave REPORT_REPO empty on GitHub Pages: the repository is read from the address (https://<owner>.github.io/<repo>/).
// On another address set it to "owner/repo". The app never holds a token: the report is only a prefilled issue form that the person sends from their own GitHub account.
export const REPORT_REPO = '';
/** Version of package.json, put in by vite.config.ts (shown in error reports). */
export const APP_VERSION: string = typeof import.meta.env.VITE_APP_VERSION === 'string' ? import.meta.env.VITE_APP_VERSION : 'dev';

// Payments (T18b): paste the Stripe Payment Link (https://buy.stripe.com/…) here to show a "Pay" button; leave it empty and no button is shown.
// It is a public link, NOT a key: never put a Stripe secret key (sk_…, rk_…, whsec_…) into the app. In the Payment Link set the redirect after payment to this app with ?paid=1 (https://github.com/teamwain/teamwain/blob/main/docs/platby.md).
export const PAYMENT_LINK = '';

// "I want a change" button (T54): a small floating link that opens a prefilled idea form of the app repository (needs REPORT_REPO or GitHub Pages, like error reports).
// People without access to the repository cannot submit the form: set false to hide it (the factory setting `app.feedbackButton: false` writes this line).
export const FEEDBACK_BUTTON = true;

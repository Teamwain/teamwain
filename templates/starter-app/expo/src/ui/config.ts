// Where error reports go: set REPORT_REPO to "owner/repo" of the GitHub repository of this app. While it is empty the message is shown without a report button.
// The app never holds a token: the report is only a prefilled issue form that the person sends from their own GitHub account.
import app from '../../app.json';

export const REPORT_REPO = '';
export const APP_VERSION: string = app.expo.version;

// Payments (T18b): paste the Stripe Payment Link (https://buy.stripe.com/…) here to show a "Pay" button; leave it empty and no button is shown.
// It is a public link, NOT a key: never put a Stripe secret key (sk_…, rk_…, whsec_…) into the app. In the Payment Link set the redirect after payment to this app with ?paid=1 (https://github.com/teamwain/teamwain/blob/main/docs/platby.md).
export const PAYMENT_LINK = '';

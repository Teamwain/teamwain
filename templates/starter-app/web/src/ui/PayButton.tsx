// "Pay" button: a plain link to the Stripe Payment Link from config.ts. Nothing is sent by the app; Stripe's own page takes the payment.
// An empty or unsafe link (see ../core/payments.ts) shows nothing.
import { paymentLink } from '../core/payments.ts';
import { PAYMENT_LINK } from './config.ts';

export function PayButton({ label }: { label: string }) {
  const href = paymentLink(PAYMENT_LINK);
  if (href === '') return null;
  // Same tab on purpose: after paying, Stripe redirects back to the app (?paid=1).
  return <a class="pay-button" href={href} rel="noopener noreferrer">{label}</a>;
}

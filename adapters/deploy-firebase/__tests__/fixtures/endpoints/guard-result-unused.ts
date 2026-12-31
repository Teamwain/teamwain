// Fixtura SEC-GATE-1: výsledek verifyServiceApiKey se nepoužije (první endpoint) / se nevyhodnotí (druhý) → červená (a).
import { onRequest } from 'firebase-functions/v2/https';
import { verifyServiceApiKey } from '../email/auth';

export const fixtureResultDropped = onRequest({ region: 'europe-west1' }, async (req, res) => {
  verifyServiceApiKey(req);
  res.status(200).json({ ok: true });
});

export const fixtureResultIgnored = onRequest({ region: 'europe-west1' }, async (req, res) => {
  const auth = verifyServiceApiKey(req);
  console.log(auth.reason);
  res.status(200).json({ ok: true });
});

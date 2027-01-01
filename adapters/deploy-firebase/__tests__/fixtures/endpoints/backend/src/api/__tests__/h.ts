// Fixtura SEC-GATE-1 (N1): nechráněný endpoint ve složce __tests__, která se do produkce dostane importem z index.ts.
import { onRequest } from 'firebase-functions/v2/https';

export const fixtureTestHidden = onRequest({ region: 'europe-west1' }, async (req, res) => {
  res.status(200).json({ ok: true });
});

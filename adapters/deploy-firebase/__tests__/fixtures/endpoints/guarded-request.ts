// Fixtura SEC-GATE-1: chráněný onRequest (klíč služby ověřen první).
import { onRequest } from 'firebase-functions/v2/https';
import { verifyServiceApiKey } from '../email/auth';

export const fixtureGuardedRequest = onRequest({ region: 'europe-west1' }, async (req, res) => {
  const auth = verifyServiceApiKey(req);
  if (!auth.ok) { res.status(401).json({ error: 'Unauthorized' }); return; }
  await db().collection('x').add({ at: Date.now() });
  res.status(200).json({ ok: true });
});

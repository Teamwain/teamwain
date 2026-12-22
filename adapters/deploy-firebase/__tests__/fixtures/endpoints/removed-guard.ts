// Fixtura SEC-GATE-1: z chráněného endpointu ODEBRÁN strážce (řádek s gate smazán) → musí být červená.
import { onCall } from 'firebase-functions/v2/https';

export const fixtureRemovedGuard = onCall({ region: 'europe-west1' }, async (request) => {
  const snap = await db().collection('x').doc(request.data.id).get();
  return { ok: snap.exists };
});

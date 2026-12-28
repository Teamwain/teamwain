// Fixtura SEC-GATE-1: práce (Firestore) PŘED strážcem → ověření přišlo pozdě.
import { onCall } from 'firebase-functions/v2/https';
import { gate } from '@example/platform-core';

export const fixtureGuardAfterWork = onCall({ region: 'europe-west1' }, async (request) => {
  const snap = await db().collection('x').doc('y').get();
  await gate(request, 'platform', 1);
  return { exists: snap.exists };
});

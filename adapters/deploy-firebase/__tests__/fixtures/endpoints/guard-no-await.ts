// Fixtura SEC-GATE-1: `gate(request)` bez await — Promise je pravdivý, ověření se nevyhodnotí → červená (a).
import { onCall } from 'firebase-functions/v2/https';
import { gate } from '@example/platform-core';

export const fixtureNoAwait = onCall({ region: 'europe-west1' }, async (request) => {
  gate(request, 'platform', 1);
  return { ok: true };
});

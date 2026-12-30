// Fixtura SEC-GATE-1: strážce ve vnořené funkci, která se nikdy nezavolá → červená (a).
import { onCall } from 'firebase-functions/v2/https';
import { gate } from '@example/platform-core';

export const fixtureNestedFn = onCall({ region: 'europe-west1' }, async (request) => {
  const check = async () => { await gate(request, 'platform', 1); };
  return { ok: typeof check };
});

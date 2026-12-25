// Fixtura SEC-GATE-1: strážce jen v komentáři a v řetězci — nepočítá se.
import { onCall } from 'firebase-functions/v2/https';

export const fixtureGuardInComment = onCall({ region: 'europe-west1' }, async (request) => {
  // await gate(request, 'platform', 1);
  const note = 'requireAuth(request)';
  /* validateAuth(request) */
  return { note, data: request.data };
});

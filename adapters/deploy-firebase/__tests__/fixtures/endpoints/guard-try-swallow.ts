// Fixtura SEC-GATE-1: `try { await gate() } catch {}` spolkne zamítnutí → červená (a).
// Druhý endpoint: stejné `try`, ale `catch` chybu znovu vyhodí (`return rethrow(err)`) → chráněný.
import { onCall } from 'firebase-functions/v2/https';
import { gate } from '@example/platform-core';

export const fixtureTrySwallow = onCall({ region: 'europe-west1' }, async (request) => {
  try {
    await gate(request, 'platform', 1);
  } catch (err) {
    console.log(err);
  }
  return { ok: true };
});

export const fixtureTryRethrow = onCall({ region: 'europe-west1' }, async (request) => {
  try {
    const { uid } = await gate(request, 'platform', 1);
    return { uid };
  } catch (err) { return rethrow(err); }
});

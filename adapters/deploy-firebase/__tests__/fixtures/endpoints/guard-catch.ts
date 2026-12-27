// Fixtura SEC-GATE-1 (N2): `.catch()` / `.then()` za strážcem zamítnutí spolkne → červená (a) u prvních dvou.
// Třetí endpoint používá výsledek strážce přes `(await gate()).uid` (řetězení až za závorkou awaitu) → chráněný.
import { onCall } from 'firebase-functions/v2/https';
import { gate } from '@example/platform-core';

export const fixtureCatchSwallow = onCall({ region: 'europe-west1' }, async (request) => {
  await gate(request, 'platform', 1).catch(() => null);
  return { ok: true };
});

export const fixtureThenSwallow = onCall({ region: 'europe-west1' }, async (request) => {
  await gate(request, 'platform', 1).then((ok) => ok, () => null);
  return { ok: true };
});

export const fixtureAwaitMember = onCall({ region: 'europe-west1' }, async (request) => {
  const uid = (await gate(request, 'platform', 1)).uid;
  return { uid };
});

// Fixtura SEC-GATE-1: dispečer `switch (action)`. První endpoint má strážce v každé větvi a `default` vyhazuje → chráněný.
// Druhý má větev `delete` bez strážce → červená (a).
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { gate } from '@example/platform-core';

export const fixtureSwitchAll = onCall({ region: 'europe-west1' }, async (request) => {
  switch (request.data.action) {
    case 'get':
    case 'list': {
      await gate(request, 'pipeline', 1);
      return { ok: true };
    }
    case 'update':
      await gate(request, 'pipeline', 2);
      return { ok: true };
    default:
      throw new HttpsError('invalid-argument', 'unknown action');
  }
});

export const fixtureSwitchGap = onCall({ region: 'europe-west1' }, async (request) => {
  switch (request.data.action) {
    case 'get':
      await gate(request, 'pipeline', 1);
      return { ok: true };
    case 'delete':
      return { deleted: true };
    default:
      throw new HttpsError('invalid-argument', 'unknown action');
  }
});

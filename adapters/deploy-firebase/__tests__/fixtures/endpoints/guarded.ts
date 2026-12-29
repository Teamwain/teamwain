// Fixtura SEC-GATE-1: chráněný callable (gate PŘED prací, s generikem v onCall).
import { onCall } from 'firebase-functions/v2/https';
import { gate } from '@example/platform-core';

export const fixtureGuarded = onCall<{ id: string }, Promise<{ ok: boolean }>>(
  { region: 'europe-west1' },
  async (request) => {
    await gate(request, 'platform', 1);
    const snap = await db().collection('x').doc(request.data.id).get();
    return { ok: snap.exists };
  },
);

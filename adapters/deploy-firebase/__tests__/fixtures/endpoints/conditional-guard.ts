// Fixtura SEC-GATE-1: strážce jen v jedné větvi → druhá větev projde bez ověření (červená).
// Druhý endpoint má strážce v OBOU větvích (if / else) → chráněný.
import { onCall } from 'firebase-functions/v2/https';
import { gate } from '@example/platform-core';

export const fixtureOneBranch = onCall({ region: 'europe-west1' }, async (request) => {
  if (request.data.admin) await gate(request, 'platform', 3);
  return { ok: true };
});

export const fixtureBothBranches = onCall({ region: 'europe-west1' }, async (request) => {
  if (request.data.action === 'records') await gate(request, 'analytics', 1);
  else await gate(request, 'analytics', 2);
  return { ok: true };
});

// Fixtura SEC-GATE-1: obálka platformy — přístup ověřuje obálka, endpoint je chráněný.
import { moduleCallable } from '@example/platform-core';

export const fixtureWrapped = moduleCallable({
  module: 'platform', action: 'x.get', level: 1, effect: 'read',
  input: z.object({}),
  handler: async () => ({ ok: true }),
});

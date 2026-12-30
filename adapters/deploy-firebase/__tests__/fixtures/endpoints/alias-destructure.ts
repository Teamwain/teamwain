// Fixtura SEC-GATE-1 (obejití 3): destrukturování z require s přejmenováním.
const { onCall: makeCall } = require('firebase-functions/v2/https');

export const fixtureAliasDestructure = makeCall({ region: 'europe-west1' }, async (request) => ({ ok: true }));

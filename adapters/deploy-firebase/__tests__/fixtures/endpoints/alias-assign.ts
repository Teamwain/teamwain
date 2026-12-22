// Fixtura SEC-GATE-1 (obejití 2): `const f = https.onRequest; f(…)` — alias přiřazením.
import * as https from 'firebase-functions/v2/https';

const f = https.onRequest;
export const fixtureAliasAssign = f({ region: 'europe-west1' }, async (req, res) => {
  res.status(200).json({ ok: true });
});

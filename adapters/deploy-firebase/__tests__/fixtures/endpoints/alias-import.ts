// Fixtura SEC-GATE-1 (obejití 1): endpoint přes alias importu. Bez strážce a bez zápisu v registru → musí být červená (a).
import { onRequest as r } from 'firebase-functions/v2/https';

export const fixtureAliasImport = r({ region: 'europe-west1' }, async (req, res) => {
  res.status(200).json({ ok: true });
});

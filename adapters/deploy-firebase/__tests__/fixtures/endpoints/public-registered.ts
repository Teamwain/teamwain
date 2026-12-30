// Fixtura SEC-GATE-1: veřejný endpoint BEZ strážce, který je zapsaný v registru (u scénáře „zelená“).
import { onRequest } from 'firebase-functions/v2/https';

export const fixturePublic = onRequest({ region: 'europe-west1', cors: true }, async (req, res) => {
  res.status(200).json({ ok: true });
});

// Fixtura SEC-GATE-1 (N3): přístup k tvůrci endpointu přes hranaté závorky s literálem → pořád endpoint (3×, červená (a)).
import * as https from 'firebase-functions/v2/https';
import * as functions from 'firebase-functions';

export const fixtureBracketOne = https["onRequest"]({ region: 'europe-west1' }, async (req, res) => { res.end(); });
export const fixtureBracketTwo = functions.https['onCall']({ region: 'europe-west1' }, async () => ({ ok: true }));
export const fixtureBracketThree = https?.["onRequest"]({ region: 'europe-west1' }, async (req, res) => { res.end(); });

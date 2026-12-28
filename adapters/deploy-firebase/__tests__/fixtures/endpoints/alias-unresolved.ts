// Fixtura SEC-GATE-1 (obejití 4): onRequest předaný jako hodnota — sken neumí rozhodnout, co s ním bude → červená (d).
import { onRequest } from 'firebase-functions/v2/https';

const makers = [onRequest];
export const fixtureHidden = makers[0]({ region: 'europe-west1' }, async (req, res) => { res.end(); });

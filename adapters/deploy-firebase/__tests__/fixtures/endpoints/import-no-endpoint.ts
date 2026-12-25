// Fixtura SEC-GATE-1: soubor importuje onCall, ale žádný endpoint v něm sken nenajde → červená (d).
import { onCall, HttpsError } from 'firebase-functions/v2/https';

export function helper(): HttpsError { return new HttpsError('internal', 'x'); }

// Fixtura SEC-GATE-1: triggery nejsou HTTP endpointy → sken je nevidí. Zmínka onRequest( v komentáři se nepočítá.
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { onDocumentWritten } from 'firebase-functions/v2/firestore';

export const fixtureCron = onSchedule('every 5 minutes', async () => { await db().collection('x').get(); });
export const fixtureDoc = onDocumentWritten('x/{id}', async () => undefined);

// Fixtura SEC-GATE-1 (N1): produkční soubor re-exportuje z __tests__ → tsc soubor zkompiluje a nasadí. Červená (d) + sken importovaného souboru.
export { fixtureTestHidden } from './__tests__/h';

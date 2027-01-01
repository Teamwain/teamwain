// T59c (G3): one definition of "the provider accepted the start". The core never tests a concrete HTTP code (Claude 200, Codex 204, Copilot 201).
// POUCENI(#579): a hard-coded `http === 200` hid Codex/Copilot starts from the start watch, the account caps and the token watch; test: __tests__/started.test.mjs.

/** A ledger row `fire` was accepted by the provider: the adapter's own `started` flag; an old row without it = any 2xx HTTP code. */
export const isStarted = (e) => (typeof e?.started === 'boolean' ? e.started : Number.isInteger(e?.http) && e.http >= 200 && e.http < 300);

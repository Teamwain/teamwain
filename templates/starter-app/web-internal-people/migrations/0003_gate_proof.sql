-- The gate's proof that it knows "Close all apps" (T92m, #1012): what it knows and when it last answered. One row only; without a fresh one the page does not say "closed" (proof.mjs).
CREATE TABLE gate_proof (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  version INTEGER NOT NULL,
  at TEXT NOT NULL
);

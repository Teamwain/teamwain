// The text → number parsers of `/veto_N` and `/unveto_N` (ported from <upstream> scripts/ops/lib/veto-bot.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7, UPSTREAM.md).
// T2l4: the code lives once, in the core (core/dispatch/veto-bot.mjs, together with `applyVeto`, which writes the b-reject status); this file only re-exports it for the adapter.
export { parseUnvetoCommand, parseVetoCommand } from '#core/dispatch/veto-bot.mjs';

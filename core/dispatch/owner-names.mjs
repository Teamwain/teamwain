// Names of the project owner as DATA (T2l4, new in the port). Upstream hard-wired the owner's first name into the texts and the STOP mark of the Patrol comment.
// Rule: the shown name = `names.owner` (project config) → first of `trust.actors` → neutral default. The protocol mark of the Patrol comment follows the routine template
// (`## DEN — STOP → {{owner}}`, owner = first of `trust.actors`), so it does NOT use `names.owner` (a display name must not break the protocol).
import { accepts, emit } from '#core/protocol/tokens.mjs';

export const OWNER_ROLE = 'owner'; // internal role token in flow rows; shown through `roleLabel`
export const DEFAULT_OWNER_NAME = 'vlastník';

const text = (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

/** Shown name of the owner: `names.owner` → `actors[0]` → `vlastník`. */
export const ownerName = ({ names, actors } = {}) => text(names?.owner) ?? text(actors?.[0]) ?? DEFAULT_OWNER_NAME;

/** First line of the comment the Patrol writes when it hands a decision to the owner (same text as the routine template renders). */
export const stopMark = (actors, lang) => `${emit('heading.dayStop', lang)} → ${text(actors?.[0]) ?? DEFAULT_OWNER_NAME}`;
/** Every accepted variant (cs + en) of the STOP mark, for READING. */
export const stopMarks = (actors) => accepts('heading.dayStop').map((m) => `${m} → ${text(actors?.[0]) ?? DEFAULT_OWNER_NAME}`);

/** Role token → shown text (`owner` → the owner's name; other roles — Chat, automat, kapitán — stay as they are). */
export const roleLabel = (role, names, actors) => (role === OWNER_ROLE ? ownerName({ names, actors }) : role);

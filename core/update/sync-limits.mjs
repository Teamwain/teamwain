// core/update/sync-limits.mjs - what a pull request of "Teamwain update" may carry: the one rule for the check of the rendered changes (sync-pr.mjs) and for `sync`, which must not make a change that check refuses (project-pins.mjs).
import { MAX_FILES } from './constants.mjs';

/** Limits of the JSON from the render step (one source for the render and the check). */
export const SYNC_LIMITS = Object.freeze({ files: MAX_FILES, fileBytes: 200_000, diffChars: 6000, pathChars: 200 });
const PATH_RE = /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))(?!(?:\.git|node_modules)(?:\/|$))[A-Za-z0-9._@+-]+(?:\/[A-Za-z0-9._@+-]+)*$/;
/** Does the text give back the same bytes? A file in another encoding would be damaged by writing it, and one with a zero byte is no text for the pull request. */
export const isExact = (bytes) => !bytes.includes(0) && Buffer.from(bytes.toString('utf8')).equals(bytes);
export const isText = (x) => typeof x === 'string' && Buffer.byteLength(x) <= SYNC_LIMITS.fileBytes;
export const okPath = (p) => typeof p === 'string' && p.length <= SYNC_LIMITS.pathChars && PATH_RE.test(p);

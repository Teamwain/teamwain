// core/queue/review-items.mjs — T37 (#492): the items of the project's review checklist (REVIEW.md) that apply to an assignment.
// The Reviewer reads the checklist from the default branch and answers every item whose trigger matches the DIFF; the validator (`prompt-queue check`)
// tells the session beforehand which items match the `touches` of its assignment, so it does not meet them for the first time in the review.
// Pure: text in, list out. A checklist item is a `## <ID> — <title>` section; an optional line `Paths: <glob>, <glob>` (or `Paths: *`) limits it to those files.
import { entriesCollide } from '#core/risk/risk.mjs';

/** The checklist file at the project root (the same default the template variable `files.reviewChecklist` gets from `teamwain init`). */
export const REVIEW_FILE = 'REVIEW.md';
const HEADING = /^##\s+([A-Z][A-Z0-9]*-?\d+)\s*[—–-]+\s*(.+?)\s*$/u;
const PATHS = /^\s*(?:[-*]\s*)?\**Paths\**:\**\s*(.+?)\s*$/iu;
/** A wildcard-only entry means "any file". */
const ANY = new Set(['*', '**', '**/*']);

/**
 * @param {string} text the checklist
 * @returns {{ id: string, title: string, paths: string[] | null }[]} `paths: null` = no restriction (the item applies to every change)
 */
export function parseReviewItems(text) {
  const items = [];
  for (const line of String(text ?? '').split('\n')) {
    const h = HEADING.exec(line);
    if (h) { items.push({ id: h[1], title: h[2], paths: null }); continue; }
    const p = PATHS.exec(line);
    const last = items.at(-1);
    if (p && last && last.paths === null) {
      const globs = p[1].split(',').map((g) => g.trim().replace(/^`|`$/g, '')).filter(Boolean);
      last.paths = globs.length === 0 || globs.some((g) => ANY.has(g)) ? null : globs;
    }
  }
  return items;
}

/** Items that apply to an assignment with these `touches`: no `Paths` = always; otherwise some `touches` entry collides with some `Paths` glob. */
export function reviewItemsFor(text, touches) {
  const list = (touches ?? []).map((t) => String(t).replace(/^\+/, ''));
  return parseReviewItems(text).filter((i) => i.paths === null || i.paths.some((g) => list.some((t) => entriesCollide(t, g))));
}

/** One line per item for the validator output: `R1 — title`. */
export const reviewItemLines = (items) => items.map((i) => `${i.id} — ${i.title}`);

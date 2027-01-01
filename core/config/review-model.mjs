// Recenzent B model rules of the project (files.reviewModel, T2v3). The rules are project DATA (no paths in core): `{ model: { reviewOpusPaths, reviewOpusContentPaths, reviewOpusPatterns } }`.
// Fail closed: no `files.reviewModel`, unreadable file or a non-object = `null` → `reviewNeedsOpus` answers Opus `nejde-overit`. Never throws.
import { loadProjectFile, projectRoot } from './index.mjs';

/** The file's `{ model }` section, or null. Validation of the lists is `reviewRules` (core/approval/review-model.mjs). */
export function loadReviewModel(root = projectRoot()) {
  try {
    const data = loadProjectFile('reviewModel', root);
    return data && typeof data === 'object' && !Array.isArray(data) && data.model && typeof data.model === 'object' ? { model: data.model } : null;
  } catch {
    return null;
  }
}

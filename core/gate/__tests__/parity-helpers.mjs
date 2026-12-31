// Shared helpers for the gate parity tests. Fixture deploy/gate-risk.json is structurally equivalent to the upstream
// rules (same sections and pattern kinds: shared/paths/checks areas, docs prefixes/mdOnly/extensions/rootFiles/codeCoupled);
// project names are replaced (pk_docs/ -> ref_docs/, docs/platform/tools.generated.md -> docs/generated-map.md, ...).
import { classifyFiles, loadGateRisk, selectChecks } from '#core/gate/gate-risk.mjs';
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';

export const BASE = 'main'; // project.defaultBranch of the fixture (upstream: master)
export const cfg = loadGateRisk(FIXTURE_PROJECT);
export const docP = (p) => `docs/${p}`;
export const pkP = (p) => `ref_docs/${p}`; // second docs prefix (upstream: the secondary docs folder)
export const kind = (files) => classifyFiles(files, cfg).kind;
export const sel = (files, c = cfg) => selectChecks(files, c);
export const JEST = 'jest'; // fixture name of the "functions jest" check

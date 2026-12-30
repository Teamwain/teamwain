// Shared helpers for the T2l1b dispatch tests (ported from upstream scripts/ops/__tests__/*).
// Parity notes (generic, no upstream project names):
//  - Upstream `loadDispatch()` read its own deploy/dispatch.json; here the sample project's `files.dispatch` plus the defaults (= upstream values) are used.
//  - The sample project has timezone UTC; upstream tests use clock times of one specific zone, so the config is loaded with timezone Europe/Prague
//    (the timezone is configuration, the code under test is identical) - same approach as core/queue/__tests__/parity-helpers.mjs.
//  - Defaults of loadWorkQueue() read the project root, so it is pinned to the sample project.
import { FIXTURE_PROJECT } from '#core/fixtures/project.mjs';
import { loadProjectFile } from '#core/config/index.mjs';
import { withDispatchDefaults } from '#core/config/dispatch.mjs';
import { validateDispatch } from '#core/dispatch/dispatch-model.mjs';

process.env.TEAMWAIN_PROJECT_ROOT = FIXTURE_PROJECT;

export const ZONE = 'Europe/Prague';
export const loadDispatch = (timezone = ZONE) => validateDispatch(withDispatchDefaults(loadProjectFile('dispatch', FIXTURE_PROJECT), { timezone }));
export { FIXTURE_PROJECT };

// Deploy adapter `pages` (T10d, #256): the project's static site goes to GitHub Pages for FREE ("Open your app"). Same deploy contract as `none`: the site is published by the workflow
// `deploy-pages.yml` (templates/workflows) on every push to the default branch, NOT by the release-train window, so the window has no unit, no step and no manual item. Options and the
// helpers (stage / enable / comment) live in lib/; the workflow runs them through the task `deploy-pages`. Only the GITHUB_TOKEN of the workflow is used: there is no secret.
const adapter = {
  kind: 'deploy',
  name: 'pages',
  async inventory() { return []; },
  async planWindow() { return { rows: [], toDeploy: [], errors: [] }; },
  async buildSteps() { return []; },
  async httpChecks() { return []; },
  async dependenciesOf() { return []; },
  async endpointScan() { return { applicable: false, files: 0, stats: { total: 0, protected: 0, publicInRegistry: 0, reviewedFalse: 0, noneProtection: 0 }, byArea: {}, red: [], yellow: [], endpoints: [], registry: [] }; },
  async probeTargets() { return { applicable: false, functions: [], hosts: [], checks: [], getQuery: {} }; },
  async secretsUsed() { return []; },
  async mergeRecords() { return { status: 'none', reasons: [], url: '' }; },
  async windowPlan() { return { go: false, only: [], steps: [], manual: [], errors: [], total: 0, deferredNames: [], deferredSteps: 0, stepsAll: 0 }; },
  async unitProblems() { return []; },
  recordsBranchPrefix() { return ''; },
  manualActions(items) { return (items ?? []).length ? [`🟡 ${items.length} položek nejde nasadit ze serveru → nasaďte je ručně, jejich seznam je v souhrnu běhu`] : []; },
  driftAction() { return { actions: [], detail: [] }; },
  async runRulesDry() { return { status: 'nespouští se (adaptér bez pravidel)', dispatched: false, what: '' }; },
};

export default adapter;

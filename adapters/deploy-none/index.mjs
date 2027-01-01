// Default deploy adapter for projects without deployment: nothing to deploy, no steps, no checks.
const adapter = {
  kind: 'deploy',
  name: 'none',
  async inventory() { return []; },
  async planWindow() { return { rows: [], toDeploy: [], errors: [] }; },
  async buildSteps() { return []; },
  async httpChecks() { return []; },
  async dependenciesOf() { return []; },
  /** T2d1: no HTTP endpoints to scan - a clean result without an error; `applicable: false` tells the core that "found nothing" is not blindness. */
  async endpointScan() { return { applicable: false, files: 0, stats: { total: 0, protected: 0, publicInRegistry: 0, reviewedFalse: 0, noneProtection: 0 }, byArea: {}, red: [], yellow: [], endpoints: [], registry: [] }; },
  /** T2d1: nothing to probe. */
  async probeTargets() { return { applicable: false, functions: [], hosts: [], checks: [], getQuery: {} }; },
  async secretsUsed() { return []; },
  /** Nothing is deployed, so there are no record PRs: nothing to merge (the batch passes without records). */
  async mergeRecords() { return { status: 'none', reasons: [], url: '' }; },
  /** Nothing is deployed: the window has no step, no manual item and no error (it passes as "nothing to deploy"). */
  async windowPlan() { return { go: false, only: [], steps: [], manual: [], errors: [], total: 0, deferredNames: [], deferredSteps: 0, stepsAll: 0 }; },
  /** No units, so no hotfix problem beyond "not in the inventory" (reported by the core). */
  async unitProblems() { return []; },
  /** No deployment records. */
  recordsBranchPrefix() { return ''; },
  /** T2c3b: no manual items, no rules: the `after` step has nothing deploy-specific to do. */
  manualActions(items) { return (items ?? []).length ? [`🟡 ${items.length} položek nejde nasadit ze serveru → nasaďte je ručně, jejich seznam je v souhrnu běhu`] : []; },
  driftAction() { return { actions: [], detail: [] }; },
  async runRulesDry() { return { status: 'nespouští se (adaptér bez pravidel)', dispatched: false, what: '' }; },
};

export default adapter;

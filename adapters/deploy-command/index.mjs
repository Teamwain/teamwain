// Deploy adapter `command` (T5d, #164): the project deploys with its OWN script (Vercel, Netlify, Cloudflare Pages, anything with a CLI). Same deploy contract as the other adapters, nothing changes in the window,
// the captain or the rollback: they call the contract only. There are no functions and no fingerprints - ONE unit (`unitName`) that is deployed as a whole, every time the window runs.
// The commands are argv data from the config (build, deploy, optional rollback), never executed here (the workflow `teamwain-lib-deploy-command.yml` runs them through bin/deploy-command.mjs, WITHOUT a shell).
import { UNIT_STATUS } from '#core/adapters/contract.mjs';
import { emptyWindowPlan } from '#core/train/window-plan.mjs';
import { SMOKE_EXPECT_STATUS, resolveOptions } from './lib/options.mjs';

const stepsOf = (o) => [
  ...(o.buildCommand ? [{ id: 'build', description: `build: ${o.buildCommand[0]}`, command: o.buildCommand }] : []),
  { id: 'deploy', description: `deploy: ${o.deployCommand[0]}`, command: o.deployCommand },
];
const unitOf = (o) => ({ name: o.unitName, class: 'normal' });
/** A config that does not load is an error of the plan (the window stops), never a throw. */
const guarded = (fn, fallback) => async (...a) => { try { return await fn(...a); } catch (err) { return fallback(String(err?.message ?? err).slice(0, 300)); } };

const adapter = {
  kind: 'deploy',
  name: 'command',

  /** One unit. Without a config (the contract probe) the inventory is empty. */
  async inventory(ctx = {}) {
    if (!ctx.config) return [];
    return [unitOf(resolveOptions(ctx))];
  },

  /** "All at once": the unit is always `changed` (nothing to fingerprint); the window decides WHEN. */
  async planWindow({ units = [], ctx = {} } = {}) {
    if (!ctx.config) return { rows: [], toDeploy: [], errors: [] };
    const o = resolveOptions(ctx);
    const row = { name: o.unitName, status: UNIT_STATUS.changed, class: units[0]?.class ?? 'normal' };
    return { rows: [row], toDeploy: [o.unitName], errors: [] };
  },

  /** build (optional) + deploy as DeployStep[]. A plan without the unit gives no step. */
  async buildSteps({ plan, ctx = {} } = {}) {
    if (!ctx.config || !plan?.toDeploy?.length) return [];
    return stepsOf(resolveOptions(ctx));
  },

  /** The HTTPS smoke URL, when configured (the workflow checks it after the deploy: status 200, no redirect). */
  async httpChecks({ ctx = {} } = {}) {
    if (!ctx.config) return [];
    const o = resolveOptions(ctx);
    return o.smokeUrl ? [{ name: o.unitName, url: o.smokeUrl, expectStatus: SMOKE_EXPECT_STATUS }] : [];
  },

  async dependenciesOf() { return []; },
  /** The deploy token is an ENVIRONMENT secret of the deploy job, not a secret read by project code. */
  async secretsUsed() { return []; },
  async endpointScan() { return { applicable: false, files: 0, stats: { total: 0, protected: 0, publicInRegistry: 0, reviewedFalse: 0, noneProtection: 0 }, byArea: {}, red: [], yellow: [], endpoints: [], registry: [] }; },
  async probeTargets() { return { applicable: false, functions: [], hosts: [], checks: [], getQuery: {} }; },
  /** No deployment records. */
  async mergeRecords() { return { status: 'none', reasons: [], url: '' }; },

  /** The whole unit goes in one window (no budget split: there is one step group). A plan error or a bad config = STOP (fail closed). */
  windowPlan: guarded(async function windowPlan({ plan, ctx = {} } = {}) {
    if (!ctx.config) return emptyWindowPlan();
    const o = resolveOptions(ctx);
    if (plan?.errors?.length) return emptyWindowPlan(plan.errors);
    if (!plan?.toDeploy?.includes(o.unitName)) return emptyWindowPlan();
    const steps = stepsOf(o);
    return { go: true, only: [o.unitName], steps, manual: [], errors: [], total: 1, deferredNames: [], deferredSteps: 0, stepsAll: steps.length };
  }, (msg) => emptyWindowPlan([msg])),

  async unitProblems({ names = [], ctx = {} } = {}) {
    if (!ctx.config) return [];
    const o = resolveOptions(ctx);
    return names.filter((n) => n !== o.unitName).map((n) => `${n}: this project has one unit (${o.unitName}) - the command adapter deploys it as a whole`);
  },
  recordsBranchPrefix() { return ''; },
  manualActions(items) { return (items ?? []).length ? [`🟡 ${items.length} položek nejde nasadit ze serveru → nasaďte je ručně, jejich seznam je v souhrnu běhu`] : []; },
  driftAction() { return { actions: [], detail: [] }; },
  async runRulesDry() { return { status: 'nespouští se (adaptér bez pravidel)', dispatched: false, what: '' }; },

  /**
   * OPTIONAL (not in the contract list, like the optional functions of other adapters): can this project roll back? Without `rollbackCommand` the answer is NO and the workflow refuses a real run
   * that asks for a rollback (fail closed, the window sees a red run before anything is deployed).
   */
  rollbackAvailable(ctx = {}) { return Boolean(ctx.config && resolveOptions(ctx).rollbackCommand); },
};

export default adapter;

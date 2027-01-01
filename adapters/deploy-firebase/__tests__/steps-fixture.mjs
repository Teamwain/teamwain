// Synthetic project for the deploy-step tests: three accounts (web: actAs; admin: wide rights; copy: no actAs), 25 callable functions on web.
import { UNIT_STATUS } from '#core/adapters/contract.mjs';

export const CANARY = 'onCanary';
const fn = (name, over = {}) => ({ name, codebase: 'default', class: 'normal', trigger: 'callable', secrets: [], ...over });

const web = Array.from({ length: 25 }, (_, i) => fn(`web${String(i).padStart(2, '0')}`));
export const REGISTRY = {
  functions: [
    ...web,
    fn(CANARY, { trigger: 'firestore' }), fn('onOrder', { trigger: 'pubsub' }), fn('nightly', { trigger: 'schedule' }),
    ...Array.from({ length: 8 }, (_, i) => fn(`crit${i}`, { class: 'critical' })),
    fn('adminApi'), fn('adminJob', { trigger: 'schedule' }), fn('adminRecover', { class: 'critical' }),
    fn('copyApi'), fn('legacy', { class: 'frozen' }),
    fn('mailer', { codebase: 'mail' }),
  ],
};

const acc = (target, wave) => ({ current: target, target, wave });
export const MAP = {
  accounts: { 'svc-web': { deployerActAs: true }, 'svc-admin': { wideRights: true, deployerActAs: false }, 'svc-copy': { deployerActAs: false } },
  waves: { w1: { order: 1 }, w2: { order: 2 } },
  functions: Object.fromEntries(REGISTRY.functions.map((f) => [f.name, f.name.startsWith('admin') ? acc('svc-admin', 'w2') : f.name === 'copyApi' ? acc('svc-copy', 'w2') : acc('svc-web', 'w1')])),
};

/** Plan in which every function but the frozen one is CHANGED. */
export const fullPlan = (registry = REGISTRY) => ({
  rows: registry.functions.map((f) => ({ name: f.name, class: f.class, codebase: f.codebase, status: f.class === 'frozen' ? UNIT_STATUS.same : UNIT_STATUS.changed })),
  toDeploy: [], errors: [],
});

/** Everything the automated deployer may deploy: no wide-rights or no-actAs account. */
export const deployerOnly = () => {
  const keep = REGISTRY.functions.filter((f) => !f.name.startsWith('admin') && f.name !== 'copyApi');
  return { registry: { functions: keep }, map: { ...MAP, functions: Object.fromEntries(keep.map((f) => [f.name, MAP.functions[f.name]])) } };
};

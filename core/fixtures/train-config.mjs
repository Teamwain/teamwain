// Release-train data of the sample project (acme/demo) for the captain / window / scope tests: the fixture project's own
// `deploy/release-train.json` plus the sections of a full train (hourly captain, event captain, quiet hours, morning window, scope check).
// Values mirror a real train (Europe/Prague windows) so DST cases stay meaningful; nothing here is project-specific data of a real project.
import { loadProjectFile } from '#core/config/index.mjs';
import { FIXTURE_PROJECT } from './project.mjs';

const HOURLY_SLOTS = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}:30`);

/** A fresh deep copy of the sample train data; `override(cfg)` may mutate it. */
export function trainConfig(override = null) {
  const base = loadProjectFile('releaseTrain', FIXTURE_PROJECT);
  const cfg = {
    ...base,
    timezone: 'Europe/Prague',
    // KAPITAN-PLOVOUCI (batch mode only): floating batch size from the history of gate failures; values mirror a real train.
    limits: { ...base.limits, batchAdaptive: { enabled: true, greenTarget: 0.5, priorFailRate: 0.1, priorWeight: 5, historyRuns: 20, historyHours: 72, hardMax: 16 } },
    windows: {
      captain: ['11:30', '19:30'],
      deploy: ['08:00', '10:00', '12:00', '14:00', '16:00', '18:00', '20:00'],
      captainHourly: { from: '00:30', to: '23:30', everyMin: 60 },
      captainEvent: { enabled: true, from: '00:00', to: '23:59', minGapMin: 20 },
    },
    morning: { captain: '06:30', deploy: '07:00' },
    quietHours: { from: '22:00', to: '07:00' },
    labels: { ...base.labels, platformBrake: 'platform-brake' },
    riskB: { ...base.riskB, requireTap: true, tapSlots: HOURLY_SLOTS, tapOnManual: true },
    scopeCheck: {
      mode: 'report',
      deleteExtend: ['docs/guides/**'],
      alwaysAllowed: ['deploy/fingerprints/**', '**/package-lock.json', 'docs/audit/skip-log.jsonl'],
      autoExtend: ['**/__tests__/**', '**/*.test.*', '**/*.spec.*', '**/fixtures/**', '**/golden/**', '**/*.snapshot.*', 'e2e/routes.json', 'docs/guides/**', 'docs/wiring/**'],
    },
  };
  const out = JSON.parse(JSON.stringify(cfg));
  if (override) override(out);
  return out;
}

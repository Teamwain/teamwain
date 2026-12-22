// Ported from <upstream> scripts/deploy/lib/endpoints.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// The pure half of endpoints.mjs: normalised function declarations (what Firebase would deploy) and the build freshness check.
// Loading the declarations from the build starts a process - that half is host/endpoints-loader.mjs.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** Druh triggeru z `__endpoint`. */
export function triggerKind(ep) {
  if (ep.callableTrigger) return 'callable';
  if (ep.httpsTrigger) return 'http';
  if (ep.scheduleTrigger) return 'schedule';
  if (ep.taskQueueTrigger) return 'taskQueue';
  if (ep.blockingTrigger) return 'blocking';
  if (ep.eventTrigger) {
    const t = String(ep.eventTrigger.eventType ?? '');
    if (t.includes('firestore')) return 'firestore';
    if (t.includes('storage')) return 'storage';
    if (t.includes('pubsub')) return 'pubsub';
    return 'event';
  }
  return 'unknown';
}

/**
 * Normalizovaná deklarace — jen to, co mění nasazenou funkci, v pevném pořadí.
 * `null`/prázdné hodnoty se vynechávají, aby otisk nezávisel na tom, jestli
 * SDK napíše `null` nebo pole vůbec neuvede.
 */
export function normalizeEndpoint(ep) {
  const out = {
    trigger: triggerKind(ep),
    platform: ep.platform ?? null,
    region: [...(ep.region ?? [])].sort(),
    memory: ep.availableMemoryMb ?? null,
    timeout: ep.timeoutSeconds ?? null,
    minInstances: ep.minInstances ?? null,
    maxInstances: ep.maxInstances ?? null,
    concurrency: ep.concurrency ?? null,
    cpu: ep.cpu ?? null,
    ingress: ep.ingressSettings ?? null,
    invoker: ep.httpsTrigger?.invoker ?? null,
    serviceAccount: ep.serviceAccountEmail ?? null,
    secrets: [...new Set((ep.secretEnvironmentVariables ?? []).map((s) => s.key))].sort(),
    schedule: ep.scheduleTrigger?.schedule ?? null,
    timeZone: ep.scheduleTrigger?.timeZone ?? null,
    eventType: ep.eventTrigger?.eventType ?? null,
    eventFilters: ep.eventTrigger?.eventFilters ?? null,
    eventFilterPathPatterns: ep.eventTrigger?.eventFilterPathPatterns ?? null,
    retry: ep.eventTrigger?.retry ?? null,
  };
  for (const k of Object.keys(out)) {
    const v = out[k];
    if (v === null || (Array.isArray(v) && v.length === 0)) delete out[k];
  }
  return out;
}

function newestMtime(dir) {
  let newest = 0;
  (function walk(d) {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === '__tests__') continue;
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.ts')) newest = Math.max(newest, statSync(p).mtimeMs);
    }
  })(dir);
  return newest;
}

/**
 * Is `<codebase>/lib/index.js` newer than every `.ts` in `<codebase>/src`?
 * A stale build would give declarations of old code and the fingerprint would lie.
 */
export function buildIsFresh(functionsDir) {
  const lib = join(functionsDir, 'lib', 'index.js');
  if (!existsSync(lib)) return { fresh: false, why: 'lib/index.js does not exist' };
  const libTime = statSync(lib).mtimeMs;
  const srcTime = newestMtime(join(functionsDir, 'src'));
  return libTime >= srcTime
    ? { fresh: true }
    : { fresh: false, why: 'src is newer than lib - run the codebase build' };
}


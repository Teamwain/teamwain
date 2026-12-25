// Ported from <upstream> scripts/ops/secret-rotation-plan.mjs + scripts/ops/lib/secret-rotation.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md) - the plan text. GENERALISED (T4g #171).
// Upstream's per-provider texts (APP-140 / APP-144: a fixed key catalogue) are replaced by ONE NEUTRAL TEMPLATE that is filled from the data of the project (`files.secretRotation`) and, when the project has a function
// registry, from the functions that bind the secret. READ-ONLY and TEXT ONLY: nothing here runs a command, reads Secret Manager or deploys; the plan is printed for a human.
// NEVER A VALUE: the commands read the new value from a prompt / a pipe of the human and print byte COUNTS only; this file never holds a value.
// Where the project has no value for a placeholder (project id, region) the command carries `<PROJECT_ID>` / `<REGION>` - the human fills it.
import { STATE, rotationStatus, statusLine } from '#core/security/secret-rotation.mjs';

const PH = { project: '<PROJECT_ID>', region: '<REGION>', stale: '<OLD_VERSION>' };
const NAME_OK = /^[A-Z][A-Z0-9_]{1,99}$/;

/** Consumers of a secret from the registry (`functions[].secrets`): `{ all, live, frozen, critical }` as sorted name lists. A registry is optional. */
export function consumersOf(secret, registry) {
  const fns = (registry?.functions ?? []).filter((f) => (f.secrets ?? []).includes(secret));
  const names = (list) => list.map((f) => f.name).sort();
  return { all: names(fns), live: names(fns.filter((f) => f.class !== 'frozen')), frozen: names(fns.filter((f) => f.class === 'frozen')), critical: names(fns.filter((f) => f.class === 'critical')) };
}

/** The commands (Secret Manager, `gcloud`): a new version from a prompt, byte checks, the pinned version per function, disabling the old version. Placeholders for what the project does not know. */
export function commandsFor(entry, { project = PH.project, region = PH.region, live = [] } = {}) {
  const n = entry.name;
  if (!NAME_OK.test(n)) throw new Error('invalid secret name');
  const add = [
    `read -rs -p '${n} (paste the NEW value, Enter): ' V; echo`,
    "printf '%s' \"$V\" | wc -c                      # length of the new value (a number) - compare with the provider",
    "printf '%s' \"$V\" | tr -cd '\\r\\n' | wc -c     # must be 0 (a CRLF from a Windows clipboard breaks the key)",
    `printf '%s' "$V" | gcloud secrets versions add ${n} --data-file=- --project=${project}; unset V`,
  ];
  const check = [
    `gcloud secrets versions access latest --secret=${n} --project=${project} | wc -c${entry.expectedBytes ? `                  # -> ${entry.expectedBytes}` : '                  # -> the same number as above'}`,
    `gcloud secrets versions access latest --secret=${n} --project=${project} | tr -cd '\\r\\n' | wc -c   # -> 0`,
  ];
  const pinned = live.length ? [
    `for fn in ${live.join(' ')}; do`,
    `  printf '%-40s %s\\n' "$fn" "$(gcloud functions describe "$fn" --region=${region} --project=${project} --format=json \\`,
    `    | jq -r '[.serviceConfig.secretEnvironmentVariables[]? | select(.key=="${n}") | .version] | join(",")')"`,
    'done',
  ] : [];
  const disable = [
    `gcloud secrets versions list ${n} --project=${project} --filter='state=ENABLED' --format='table(name.basename(),createTime)'   # version numbers only`,
    `gcloud secrets versions disable ${PH.stale} --secret=${n} --project=${project}   # disable, NOT destroy`,
  ];
  return { add, check, pinned, disable };
}

/**
 * The plan of ONE secret as lines of text.
 * @param entry a validated entry of the data; @param opts `{ registry, project, region, now }`
 */
export function renderPlan(entry, { registry = null, project, region, now = new Date() } = {}) {
  const st = rotationStatus(entry, now);
  const c = consumersOf(entry.name, registry);
  const L = [`== ${entry.name} ==`, `state: ${statusLine(st)}`];
  L.push(`kind: ${entry.kind === 'bound' ? 'stored in Secret Manager and bound to functions -> a new version + a redeploy of the bound functions' : 'provider-only -> revoke at the provider, nothing is stored here'}${entry.provider ? ` - provider: ${entry.provider}` : ''}`);
  if (entry.kind === 'bound' && registry && c.all.length === 0) L.push('NOTE: the data says "bound", but no function of the registry binds this name - check before you rotate');
  if (entry.kind !== 'bound' && c.all.length) L.push(`NOTE: the data says "provider-only", but ${c.all.length} function(s) of the registry bind this name - check before you only revoke it`);
  L.push('', '1) Create the new value', `  ${entry.rotateAt ?? 'at the provider of this secret (the project data names no link: add `rotateAt`)'}`);
  if (entry.notes) L.push(`  note: ${entry.notes}`);
  if (entry.kind !== 'bound') {
    L.push('', '2) Revoke the old value at the provider; nothing is stored or deployed here.', '', `3) Record the date: set lastRotated of ${entry.name} in the project data (files.secretRotation).`);
    return L;
  }
  const cmd = commandsFor(entry, { project, region, live: c.live });
  L.push('', '2) New version (a shell with gcloud, NOT a script that logs; the value never leaves your terminal)', ...cmd.add.map((l) => `  ${l}`), '  # stored version (byte counts only):', ...cmd.check.map((l) => `  ${l}`));
  L.push('', `3) Redeploy the bound functions through the factory's deploy (${c.live.length} live: ${c.live.join(', ') || 'none'}; critical: ${c.critical.join(', ') || 'none'})`);
  if (c.frozen.length) L.push(`  frozen (${c.frozen.length}: ${c.frozen.join(', ')}) keep the old version: do NOT disable the old version while they run`);
  if (cmd.pinned.length) L.push('  # which version does each live function pin? (version numbers only; wait for one number = the new version)', ...cmd.pinned.map((l) => `  ${l}`));
  L.push('', '4) Disable the old version only after every live bound function uses the new one', ...cmd.disable.map((l) => `  ${l}`));
  if (entry.rotateAt) L.push(`  then revoke the old value at the provider: ${entry.rotateAt}`);
  L.push('', `5) Record the date: set lastRotated of ${entry.name} in the project data (files.secretRotation).`);
  return L;
}

/** Overview table of all states (names and numbers). */
export function renderTable(statuses, registry = null) {
  const rows = statuses.map((s) => `| ${s.name} | ${s.state} | ${s.lastRotated ?? '-'} | ${s.maxAgeDays} | ${s.dueInDays ?? '-'} | ${registry ? consumersOf(s.name, registry).all.length : '-'} |`);
  return ['| secret | state | last rotated | max age (days) | due in (days) | bound functions |', '|---|---|---|---|---|---|', ...rows];
}

export { STATE };

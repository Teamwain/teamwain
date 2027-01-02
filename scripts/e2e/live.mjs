// scripts/e2e/live.mjs - T22a (#420): `node scripts/e2e/live.mjs render|run|report|cleanup` - the steps of .github/workflows/e2e-live.yml.
//   pick    --profiles changed|all|a,b --sha SHA          (T107, #1235) `changed` = the profiles changed since the last green run of all; writes `profiles` (a comma list, may be empty) to GITHUB_OUTPUT (GITHUB_TOKEN)
//   render  --out DIR [--profiles all|a,b] [--ref REF] [--scenario profiles|beginner|skipped-gate]   renders every profile like the bootstrap (no token in this step); `beginner` (T22c, #453) renders the template repository itself; `skipped-gate` (T30, #482) a web-pwa project + the probe workflow
//   run     --in DIR --run-id ID --results FILE           push + workflows + judging in the scratch repository (E2E_TOKEN)
//   report  --results FILE                                the issue comment + job summary (GITHUB_TOKEN)
//   cleanup                                               deletes e2e/* branches older than 7 days (E2E_TOKEN)
// Exit: 0 ok (run: every profile green), 1 a profile is not green, 2 bad input.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { BEGINNER, E2E_REPO, PROFILES, SCENARIOS, BEGINNER_COMMENT_MARKER, SKIPPED_GATE, SKIPPED_GATE_COMMENT_MARKER, skippedProfiles } from './live/constants.mjs';
import { pickChanged } from './live/changed.mjs';
import { runBeginner } from './live/beginner.mjs';
import { cleanupBranches, cleanupRulesets } from './live/cleanup.mjs';
import { githubClient, redact } from './live/github.mjs';
import { publishReport } from './live/report.mjs';
import { readTree, removeDir, renderBeginner, renderProfile, tempOut } from './live/render.mjs';
import { exitCode, runLive } from './live/run.mjs';
import { runSkippedGate, renderSkippedGate } from './live/skipped-gate.mjs';
import { buildBeginnerTable, buildSkippedGateTable, buildTable } from './live/table.mjs';

const ROOT = join(import.meta.dirname, '..', '..');
const OPTIONS = { out: { type: 'string' }, in: { type: 'string' }, profiles: { type: 'string', default: 'all' }, ref: { type: 'string' }, sha: { type: 'string' }, 'run-id': { type: 'string' }, results: { type: 'string' }, scenario: { type: 'string', default: 'profiles' } };
const repoOf = (env) => env.E2E_REPO || E2E_REPO;
const devConfig = () => { try { return JSON.parse(readFileSync(join(ROOT, 'teamwain.config.json'), 'utf8')); } catch { return {}; } };

/** `all` or a comma list of known profiles. @returns {string[]|null} null = a bad name */
export function pickProfiles(text) {
  if (!text || text === 'all') return [...PROFILES];
  const list = text.split(',').map((s) => s.trim()).filter(Boolean);
  return list.length && list.every((p) => PROFILES.includes(p)) && new Set(list).size === list.length ? list : null;
}

export async function main(argv, { env = process.env, write = console.log, fetchImpl, sleep, now } = {}) {
  const [cmd, ...rest] = argv;
  let p;
  try { p = parseArgs({ args: rest, options: OPTIONS, strict: true }).values; } catch (e) { write(`live: ${e.message}`); return 2; }
  const token = cmd === 'report' || cmd === 'pick' ? env.GITHUB_TOKEN : env.E2E_TOKEN;
  try {
    if (cmd === 'pick') {
      let list = p.profiles;
      if (list === 'changed') {
        if (!/^[0-9a-f]{40}$/.test(p.sha ?? '') || !env.GITHUB_REPOSITORY) { write('live pick: --sha SHA and GITHUB_REPOSITORY are required'); return 2; }
        const r = await pickChanged(githubClient({ token, ...(fetchImpl ? { fetchImpl } : {}) }), { repo: env.GITHUB_REPOSITORY, sha: p.sha });
        list = r.profiles.join(',');
        const line = `Live test of the changed profiles since ${r.since.slice(0, 12)}: ${list || 'none, nothing to run'}`;
        write(line);
        if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${line}\n`);
      } else if (!pickProfiles(list)) { write('live pick: --profiles must be `changed`, `all` or known profile names'); return 2; }
      if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `profiles=${list}\n`);
      return 0;
    }
    if (cmd === 'render' && !SCENARIOS.includes(p.scenario)) { write(`live render: --scenario must be one of ${SCENARIOS.join(', ')}`); return 2; }
    if (cmd === 'render' && p.scenario === 'beginner') {
      if (!p.out) { write('live render: --out DIR is required'); return 2; }
      const tmp = tempOut();
      try {
        const { files } = renderBeginner({ out: tmp, ...(p.ref ? { ref: p.ref } : {}) });
        for (const [rel, f] of files) { const to = join(p.out, BEGINNER.id, rel); mkdirSync(join(to, '..'), { recursive: true }); writeFileSync(to, f.data, { mode: f.mode }); }
        writeFileSync(join(p.out, 'manifest.json'), `${JSON.stringify({ scenario: 'beginner', profiles: [BEGINNER.id], skipped: {}, ref: p.ref ?? null }, null, 2)}\n`);
        write(`rendered ${BEGINNER.id}: ${files.size} files`);
      } finally { removeDir(tmp); }
      return 0;
    }
    if (cmd === 'render' && p.scenario === 'skipped-gate') {
      if (!p.out) { write('live render: --out DIR is required'); return 2; }
      const { files } = renderSkippedGate({ ...(p.ref ? { ref: p.ref } : {}), repo: repoOf(env) });
      for (const [rel, f] of files) { const to = join(p.out, SKIPPED_GATE.id, rel); mkdirSync(join(to, '..'), { recursive: true }); writeFileSync(to, f.data, { mode: f.mode }); }
      writeFileSync(join(p.out, 'manifest.json'), `${JSON.stringify({ scenario: 'skipped-gate', profiles: [SKIPPED_GATE.id], skipped: {}, ref: p.ref ?? null }, null, 2)}\n`);
      write(`rendered ${SKIPPED_GATE.id}: ${files.size} files`);
      return 0;
    }
    if (cmd === 'render') {
      const profiles = pickProfiles(p.profiles);
      if (!profiles || !p.out) { write('live render: --out DIR is required; --profiles must be `all` or known profile names'); return 2; }
      const skipped = skippedProfiles(devConfig());
      mkdirSync(p.out, { recursive: true }); // every chosen profile may be skipped (a change in the iOS starter only)
      for (const profile of profiles.filter((x) => !skipped[x])) {
        const tmp = tempOut();
        try {
          const { files } = renderProfile({ profile, out: tmp, ...(p.ref ? { ref: p.ref } : {}), repo: repoOf(env) });
          for (const [rel, f] of files) { const to = join(p.out, profile, rel); mkdirSync(join(to, '..'), { recursive: true }); writeFileSync(to, f.data, { mode: f.mode }); }
          write(`rendered ${profile}: ${files.size} files`);
        } finally { removeDir(tmp); }
      }
      writeFileSync(join(p.out, 'manifest.json'), `${JSON.stringify({ profiles, skipped: Object.fromEntries(Object.entries(skipped).filter(([k]) => profiles.includes(k))), ref: p.ref ?? null }, null, 2)}\n`);
      return 0;
    }
    if (cmd === 'run') {
      if (!p.in || !p['run-id'] || !p.results || !/^[A-Za-z0-9._-]{1,40}$/.test(p['run-id'])) { write('live run: --in DIR --run-id ID --results FILE are required (the id: letters, digits, . _ -)'); return 2; }
      const api = githubClient({ token, ...(fetchImpl ? { fetchImpl } : {}) });
      const manifest = JSON.parse(readFileSync(join(p.in, 'manifest.json'), 'utf8'));
      if (manifest.scenario === 'beginner') {
        const result = await runBeginner(api, { files: readTree(join(p.in, BEGINNER.id)), runId: p['run-id'], repo: repoOf(env), token, log: write, ...(sleep ? { sleep } : {}), ...(now ? { now } : {}) });
        writeFileSync(p.results, `${JSON.stringify({ ref: manifest.ref, scenario: 'beginner', results: [result] }, null, 2)}\n`);
        return exitCode([result]);
      }
      if (manifest.scenario === 'skipped-gate') {
        const result = await runSkippedGate(api, { files: readTree(join(p.in, SKIPPED_GATE.id)), runId: p['run-id'], repo: repoOf(env), token, log: write, ...(sleep ? { sleep } : {}), ...(now ? { now } : {}) });
        writeFileSync(p.results, `${JSON.stringify({ ref: manifest.ref, scenario: 'skipped-gate', results: [result] }, null, 2)}\n`);
        return exitCode([result]);
      }
      const results = await runLive(api, { profiles: manifest.profiles, skipped: manifest.skipped, runId: p['run-id'], load: (profile) => readTree(join(p.in, profile)), repo: repoOf(env), token, log: write, ...(sleep ? { sleep } : {}), ...(now ? { now } : {}) });
      writeFileSync(p.results, `${JSON.stringify({ ref: manifest.ref, results }, null, 2)}\n`);
      return exitCode(results);
    }
    if (cmd === 'report') {
      if (!p.results || !env.GITHUB_REPOSITORY) { write('live report: --results FILE and GITHUB_REPOSITORY are required'); return 2; }
      const api = githubClient({ token, ...(fetchImpl ? { fetchImpl } : {}) });
      const { ref, results, scenario } = JSON.parse(readFileSync(p.results, 'utf8'));
      const runUrl = env.GITHUB_SERVER_URL && env.GITHUB_RUN_ID ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}` : undefined;
      const beginner = scenario === 'beginner';
      const gate = scenario === 'skipped-gate';
      const body = beginner ? buildBeginnerTable(results[0], { runUrl, ref: ref ?? undefined }) : gate ? buildSkippedGateTable(results[0], { runUrl, ref: ref ?? undefined }) : buildTable(results, { runUrl, ref: ref ?? undefined });
      if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${body}\n`);
      const r = await publishReport(api, { repo: env.GITHUB_REPOSITORY, body, ...(beginner ? { marker: BEGINNER_COMMENT_MARKER } : gate ? { marker: SKIPPED_GATE_COMMENT_MARKER } : {}) });
      write(`report: issue #${r.issue}, comment ${r.created ? 'created' : 'updated'}`);
      return 0;
    }
    if (cmd === 'cleanup') {
      const api = githubClient({ token, ...(fetchImpl ? { fetchImpl } : {}) });
      const r = await cleanupBranches(api, { repo: repoOf(env), log: write });
      const rs = await cleanupRulesets(api, { repo: repoOf(env), log: write });
      write(`cleanup: ${r.checked} branches checked, ${r.deleted.length} deleted, ${rs.deleted.length} leftover rulesets deleted`);
      return 0;
    }
  } catch (e) { write(`live ${cmd}: ${redact(String(e.message).split('\n')[0].slice(0, 300), token)}`); return 2; }
  write('usage: live.mjs pick|render|run|report|cleanup (see the header of this file)');
  return 2;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) process.exitCode = await main(process.argv.slice(2));

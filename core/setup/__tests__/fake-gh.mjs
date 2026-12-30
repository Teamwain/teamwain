// Test helper (T6b, #182): a fake `gh` / `git` executor. It RECORDS every call and keeps a small in-memory GitHub; nothing touches the network or a real repository.
import { cpSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GATE_CONTEXT } from '#core/gate/gate-status.mjs';
import { notifyChannels } from '#core/init/init.mjs';

export { GATE_CONTEXT };

/** @param {{ authStatusBroken?: boolean, repoMissing?: boolean, admin?: boolean, forbidden?: RegExp[], labels?: string[], environments?: object, rulesets?: object[], secrets?: object, prs?: object[], issues?: object[], isPrivate?: boolean, authed?: boolean, origin?: string, dirty?: boolean, users?: object, ownerType?: string|null, teams?: object }} init (`forbidden`: paths answered with 403 for writes; `ownerType`: owner.type of the repo, default `User`, null = not given; `teams`: `org/slug` -> id) */
export function fakeGithub(init = {}) {
  const st = {
    labels: [...(init.labels ?? [])], environments: { ...(init.environments ?? {}) }, rulesets: [...(init.rulesets ?? [])], secrets: { ...(init.secrets ?? {}) },
    prs: [...(init.prs ?? [])], issues: [...(init.issues ?? [])], dirty: init.dirty ?? true, users: init.users ?? { 'acme-owner': 11, 'second-user': 22 }, teams: init.teams ?? { 'acme/platform': 33 }, pages: init.pages ?? null,
    // T12a (#265): the `security_and_analysis` block of `GET /repos/{r}` (default: both on, so older tests see no change; `init.secretProtection: 'off'` = both disabled, `'hidden'` = the block is not shown, as to a non-admin)
    sa: init.secretProtection === 'off' ? { secret_scanning: { status: 'disabled' }, secret_scanning_push_protection: { status: 'disabled' } } : { secret_scanning: { status: 'enabled' }, secret_scanning_push_protection: { status: 'enabled' } },
  };
  const calls = [];
  const json = (v) => ({ status: 0, stdout: JSON.stringify(v), stderr: '' });
  const http = (code) => ({ status: 1, stdout: '', stderr: `gh: Not Found (HTTP ${code})` });
  function gh(args, input) {
    // T9c: `auth status` is what a proxy session breaks (`authStatusBroken`): the wizard must not depend on it; the login is judged by `api user` (REST).
    if (args[0] === 'auth' && args[1] === 'status') return init.authed === false || init.authStatusBroken ? { status: 1, stdout: '', stderr: 'The token in GH_TOKEN is invalid' } : { status: 0, stdout: 'ok', stderr: '' };
    if (args[0] === 'api' && args[1] === 'user') return init.authed === false ? { status: 1, stdout: '', stderr: 'gh: Bad credentials (HTTP 401)' } : json({ login: 'acme-owner' });
    if (args[0] === 'api' && /^repos\/[^/]+\/[^/]+$/.test(args[1] ?? '')) return init.repoMissing ? http(404) : json({ permissions: { admin: init.admin ?? true }, private: init.isPrivate ?? false });
    if (args[0] === 'auth' && args[1] === 'token') return { status: 0, stdout: 'FAKE-GH-LOGIN-TOKEN-0123\n', stderr: '' };
    if (args[0] === 'secret' && args[1] === 'set') {
      const env = args[args.indexOf('--env') + 1];
      (st.secrets[env] ??= []).push(args[2]);
      return { status: 0, stdout: '', stderr: '' };
    }
    if (args[0] !== 'api') return http(404);
    const method = args[2];
    // T9c: `forbidden` = regexes of paths the proxy refuses with 403 (only writes and environment reads, like the real one)
    if ((init.forbidden ?? []).some((re) => re.test(args[3].split('?')[0]) && (method !== 'GET' || re.forGet))) return { status: 1, stdout: '', stderr: 'gh: Request forbidden: not permitted through this proxy (HTTP 403)' };
    const [path, query] = args[3].split('?');
    const page = Number(/(?:^|&)page=(\d+)/.exec(query ?? '')?.[1] ?? 1);
    const body = input ? JSON.parse(input) : undefined;
    let m;
    if ((m = /^\/repos\/[^/]+\/[^/]+$/.exec(path)) && method === 'GET') return json({ private: init.isPrivate ?? false, permissions: { admin: init.admin ?? true }, ...(init.ownerType === null ? {} : { owner: { type: init.ownerType ?? 'User' } }), ...(init.secretProtection === 'hidden' ? {} : { security_and_analysis: st.sa }) });
    if (/^\/repos\/[^/]+\/[^/]+$/.test(path) && method === 'PATCH') { for (const [k, v] of Object.entries(body?.security_and_analysis ?? {})) if (!init.secretProtectionIgnoresPatch) st.sa[k] = { status: v.status }; return json({ ok: true }); } // T12a
    if ((m = /^\/orgs\/([^/]+)\/teams\/([^/]+)$/.exec(path)) && method === 'GET') return st.teams[`${m[1]}/${m[2]}`] ? json({ id: st.teams[`${m[1]}/${m[2]}`], slug: m[2] }) : http(404);
    if (/\/labels$/.test(path)) { if (method === 'POST') { st.labels.push(body.name); return json({ name: body.name }); } return json(page === 1 ? st.labels.map((name) => ({ name })) : []); }
    if ((m = /\/collaborators\/([^/]+)\/permission$/.exec(path)) && method === 'GET') return init.permissions?.[m[1]] === 'down' ? http(502) : init.permissions?.[m[1]] ? json({ permission: init.permissions[m[1]] }) : http(404); // T109
    if ((m = /^\/users\/(.+)$/.exec(path))) return st.users[m[1]] ? json({ id: st.users[m[1]], type: 'User', login: m[1] }) : http(404);
    if ((m = /\/environments\/([^/]+)\/secrets$/.exec(path))) return json({ secrets: page === 1 ? (st.secrets[decodeURIComponent(m[1])] ?? []).map((name) => ({ name })) : [] });
    if ((m = /\/environments\/([^/]+)\/deployment-branch-policies$/.exec(path)) && method === 'POST') { const e = st.environments[decodeURIComponent(m[1])]; if (!e) return http(404); (e.branches ??= []).push(body.name); return json({ name: body.name }); }
    if ((m = /\/environments\/([^/]+)\/deployment-branch-policies$/.exec(path))) { const e = st.environments[decodeURIComponent(m[1])]; return e?.branches ? json({ branch_policies: e.branches.map((name) => ({ name })) }) : http(404); }
    if ((m = /\/environments\/([^/]+)$/.exec(path))) {
      const name = decodeURIComponent(m[1]);
      if (method === 'GET') return st.environments[name] ? json(st.environments[name]) : http(404);
      st.environments[name] = { name, deployment_branch_policy: body.deployment_branch_policy ?? null, protection_rules: [...(body.wait_timer ? [{ type: 'wait_timer', wait_timer: body.wait_timer }] : []), ...(body.reviewers ? [{ type: 'required_reviewers', prevent_self_review: Boolean(body.prevent_self_review), reviewers: body.reviewers.map((r) => ({ type: r.type, reviewer: { id: r.id, login: Object.keys(st.users).find((u) => st.users[u] === r.id) } })) }] : [])] };
      return json({ name });
    }
    if (/\/rulesets$/.test(path) && init.rulesetsRefused) return { status: 1, stdout: '', stderr: `gh: ${init.rulesetsRefused}` }; // CH17: the whole text of `gh`, for reading too
    if (/\/rulesets$/.test(path)) { if (method === 'POST') { st.rulesets.push({ ...body, id: 100 + st.rulesets.length }); return json({ id: 100 + st.rulesets.length - 1 }); } return json(st.rulesets.map(({ id, name, target, enforcement }) => ({ id, name, target: target ?? 'branch', enforcement: enforcement ?? 'active' }))); }
    if ((m = /\/rulesets\/(\d+)$/.exec(path))) return json(st.rulesets.find((r) => r.id === Number(m[1])));
    if (/\/pulls$/.test(path)) { if (method === 'POST') { const pr = { html_url: `https://github.com/acme/demo/pull/${st.prs.length + 1}`, head: body.head, draft: body.draft, base: body.base }; st.prs.push(pr); return json(pr); } if (!/(?:^|&)head=/.test(query ?? '')) return json(st.prs.map((p) => ({ ...p, head: { ref: p.head, repo: { full_name: 'acme/demo' } } }))); return json(st.prs.filter((p) => query.includes(encodeURIComponent(`acme:${p.head}`)))); }
    if ((m = /\/issues\/(\d+)\/comments$/.exec(path)) && method === 'GET') return json((st.comments ?? []).filter((c) => c.issue === Number(m[1])).map((c) => ({ user: { type: 'Bot' }, ...c })));
    if ((m = /\/issues\/(\d+)\/comments$/.exec(path)) && method === 'POST') { (st.comments ??= []).push({ issue: Number(m[1]), ...body }); return json({}); }
    if ((m = /\/issues\/(\d+)$/.exec(path)) && method === 'GET') { const i = st.issues.find((x) => x.number === Number(m[1])); return i ? json(i) : http(404); } // T10a
    if ((m = /\/branches\/[^/]+$/.exec(path)) && method === 'GET') return init.branchesForbidden ? http(403) : json({ protected: init.branchProtected ?? false }); // T10a
    if ((m = /\/issues\/(\d+)$/.exec(path)) && method === 'PATCH') { const i = st.issues.find((x) => x.number === Number(m[1])); Object.assign(i, body); return json(i); }
    if (/\/labels\/[^/]+$/.test(path) && method === 'GET') return st.labels.includes(decodeURIComponent(path.split('/').pop())) ? json({}) : http(404);
    if (/\/issues$/.test(path)) { if (method === 'POST') { st.issues.push({ ...body, number: st.issues.length + 1, state: 'open', html_url: `https://github.com/acme/demo/issues/${st.issues.length + 1}` }); return json({ number: st.issues.length, html_url: `https://github.com/acme/demo/issues/${st.issues.length}` }); } return json(st.issues); }
    if (/\/repos\/[^/]+\/[^/]+\/actions\/secrets$/.test(path) && method === 'GET') return json({ secrets: page === 1 ? (init.repoSecrets ?? []).map((name) => ({ name })) : [] }); // T10j: names of the REPOSITORY secrets
    // T10j (#284): GitHub Pages: `init.pages` = the state at the start (`{ build_type, html_url }`), a POST (not in `forbidden`) switches it on with the source "workflow"
    if (/\/repos\/[^/]+\/[^/]+\/pages$/.test(path)) {
      if (method === 'POST') { st.pages = { build_type: body.build_type, html_url: 'https://acme.github.io/demo/' }; return json(st.pages); }
      return st.pages ? json(st.pages) : http(404);
    }
    return http(404);
  }
  function git(args) {
    const ok = (stdout = '') => ({ status: 0, stdout, stderr: '' });
    if (args[0] === 'rev-parse' && args[1] === '--is-inside-work-tree') return ok('true');
    if (args[0] === 'rev-parse') return ok(`${init.branch ?? 'main'}\n`);
    if (args[0] === 'rev-list') return init.ahead === null ? { status: 128, stdout: '', stderr: 'unknown revision' } : ok(`${init.ahead ?? 0}\n`);
    if (args[0] === 'ls-remote') return ok([init.defaultBranch ?? 'main', ...st.prs.map((p) => p.head)].map((b) => `0\trefs/heads/${b}\n`).join(''));
    if (args[0] === 'show-ref') return { status: st.prs.some((p) => args.at(-1) === `refs/heads/${p.head}`) ? 0 : 1, stdout: '', stderr: '' };
    if (args[0] === 'remote') return ok(`${init.origin ?? 'git@github.com:acme/demo.git'}\n`);
    if (args[0] === 'status') return ok(st.dirty ? '?? teamwain.config.json\n' : '');
    if (args[0] === 'commit') { st.dirty = false; return ok(); }
    if (args[0] === 'push' && init.pushFails && args.some((x) => /^HEAD:/.test(x))) return { status: 1, stdout: '', stderr: 'remote: error: GH013: Repository rule violations found' }; // T10a
    if (args[0] === 'reset') { st.dirty = true; return ok(); }
    return ok();
  }
  const exec = (cmd, args, opts = {}) => { calls.push({ cmd, args: [...args], input: opts.input, cwd: opts.cwd }); return cmd === 'git' ? git(args) : gh(args, opts.input); };
  /** Calls that change something (a write to GitHub or to the repository). */
  const writes = () => calls.filter((c) => (c.cmd === 'gh' && ((c.args[0] === 'api' && c.args[1] === '-X' && c.args[2] !== 'GET') || (c.args[0] === 'secret' && c.args[1] === 'set'))) || (c.cmd === 'git' && ['switch', 'add', 'commit', 'push'].includes(c.args[0])));
  return { exec, calls, writes, st, at: (branch) => { init.branch = branch; } };
}

export const SECRET = 'S3CR3T-VALUE-9f2a71';
export const DATE = '2026-12-10';
/** Answers that switch on every GitHub step (the channel notify adapter is the first installed one: core knows no channel by name). */
export const ANSWERS = { repo: 'acme/demo', owner: 'acme-owner', approvers: 'second-user', run: 'actions', deploy: 'command', notify: notifyChannels()[0], trialIssue: 'ano' };
export const noDoctor = async () => ({ code: 0, lines: ['(doctor stub)'] });

const FIXTURE = new URL('../../fixtures/project/deploy/', import.meta.url);
/** An empty project dir with the project's own data files (work queue, ruleset, release train) that `init` does not create. */
export function project() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-steps-')));
  mkdirSync(join(dir, 'deploy'));
  for (const f of ['work-queue.json', 'release-train.json']) cpSync(new URL(f, FIXTURE), join(dir, 'deploy', f));
  writeFileSync(join(dir, 'deploy', 'ruleset.json'), JSON.stringify({ schemaVersion: 1, requiredChecks: [GATE_CONTEXT] }));
  return dir;
}

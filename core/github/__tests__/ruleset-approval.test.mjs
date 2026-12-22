// Ported from <upstream> scripts/release/__tests__/ruleset-master.test.mjs (approval part, SEC-RULESET-SCHVALENI #1254) @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import approveNone from '#adapters/approve-none/index.mjs';
import { main } from '../ruleset-cli.mjs';
import { approvalTarget, branchRuleset, desiredRulesets, loadRulesetSettings, planRulesets, tagRuleset } from '../ruleset.mjs';
import { adapters, allow, asGitHub, boomApi, capture, deny, fakeApi, project, writes } from './ruleset-helpers.mjs';

// The gate records what the owner had already seen when it was asked (the plan + the target line must precede the approval, #1254).
const spy = (ok, out = []) => { const calls = []; const f = async (step, target) => { calls.push({ step, target, seen: out.join('\n') }); return ok ? { ok: true, code: 0, message: '' } : { ok: false, code: 2, message: `missing approval: ${step} ${target}` }; }; f.calls = calls; return f; };
const SHA8 = /^[0-9a-f]{8}$/;
const TARGET_NAME = /^[a-z0-9][a-z0-9._/-]{0,99}$/; // mirror of the approval target kind `name` (letters, digits, . _ / -; no colon, no `..`)

describe('approval wiring (parity: require-wiring "ruleset-master: --apply / --remove" + SEC-RULESET-SCHVALENI #1254)', () => {
  // parity: bez schválení: exit 2, jen GET (žádný zápis), cíl repo/rozsah/akce/sha8
  test('without approval: exit 2 (the approval code); only GET reads happened, no write', async () => {
    for (const mode of ['--apply', '--remove']) {
      const c = capture();
      const gate = deny();
      const a = fakeApi(mode === '--remove' ? [asGitHub(branchRuleset(loadRulesetSettings(project())), 7)] : []);
      assert.equal(await main([mode], { ...c, root: project(), api: a.api, adapters, requireApproval: gate }), 2, mode);
      assert.equal(gate.calls[0][0], 'ruleset-apply');
      assert.deepEqual(writes(a.calls), [], mode);
      assert.match(c.out.join('\n'), /missing approval: ruleset-apply acme\/demo\/all\//);
    }
  });

  test('target by --only: branch / tags / without --only = all', async () => {
    for (const [argv, scope] of [[['--apply', '--only', 'branch'], 'branch'], [['--apply', '--only', 'tags'], 'tags'], [['--apply'], 'all']]) {
      const gate = deny();
      await main(argv, { ...capture(), root: project(), api: fakeApi().api, adapters, requireApproval: gate });
      assert.equal(gate.calls[0][1].split('/')[2], scope, argv.join(' '));
    }
  });

  // parity: --dry-run a --json schválení nevolají; --json ani API
  test('--dry-run and --json ask no approval', async () => {
    const gate = allow();
    assert.equal(await main(['--json'], { ...capture(), root: project(), api: boomApi, requireApproval: gate }), 0);
    assert.equal(await main(['--dry-run'], { ...capture(), root: project(), api: fakeApi().api, requireApproval: gate }), 0);
    assert.equal(gate.calls.length, 0);
  });

  test('NEW: with the real approve-none adapter --apply changes nothing (no write at all)', async () => {
    const c = capture();
    const a = fakeApi();
    const code = await main(['--apply'], { ...c, root: project(), api: a.api, adapters });
    assert.notEqual(code, 0);
    assert.match(c.out.join('\n'), /no approval channel/);
    assert.deepEqual(writes(a.calls), []);
  });

  test('NEW: the real requireApproval is awaited (a rejecting gate is never treated as approval)', async () => {
    const c = capture();
    const a = fakeApi();
    const code = await main(['--apply'], { ...c, root: project(), api: a.api, adapters: { approve: { ...approveNone, verify: async () => { throw new Error('x'); } } } });
    assert.notEqual(code, 0);
    assert.deepEqual(writes(a.calls), []);
  });

  // parity: (a) --apply vypíše plán a cíl …/all/apply/<sha8> dřív, než zavolá requireApproval
  test('(a) --apply prints the plan and the target .../all/apply/<sha8> before it calls requireApproval', async () => {
    const c = capture(); const gate = spy(true, c.out);
    assert.equal(await main(['--apply'], { ...c, root: project(), api: fakeApi().api, adapters, requireApproval: gate }), 0);
    assert.equal(gate.calls.length, 1);
    const { step, target, seen } = gate.calls[0];
    assert.equal(step, 'ruleset-apply');
    const [owner, repo, scope, action, sha] = target.split('/');
    assert.deepEqual([owner, repo, scope, action], ['acme', 'demo', 'all', 'apply']);
    assert.match(sha, SHA8);
    assert.match(seen, /CREATE/);
    assert.ok(seen.includes(`Approval: /schvaluji ruleset-apply ${target}`), seen);
  });

  // parity: (b) --apply a --remove nad stejným stavem → různé cíle (akce je v cíli)
  test('(b) --apply and --remove over the same state -> different targets (the action is in the target)', async () => {
    const root = project(); const st = loadRulesetSettings(root);
    const existing = [asGitHub({ ...branchRuleset(st), enforcement: 'evaluate' }, 7), asGitHub(tagRuleset(st), 8)];
    const ga = spy(false); const gr = spy(false);
    await main(['--apply'], { ...capture(), root, api: fakeApi(existing).api, adapters, requireApproval: ga });
    await main(['--remove'], { ...capture(), root, api: fakeApi(existing).api, adapters, requireApproval: gr });
    assert.equal(ga.calls[0].target.split('/')[3], 'apply');
    assert.equal(gr.calls[0].target.split('/')[3], 'remove');
    assert.notEqual(ga.calls[0].target, gr.calls[0].target);
    // The content of remove = the rulesets to delete: another id -> another sha8.
    const desired = desiredRulesets(st);
    const t1 = approvalTarget({ repo: 'a/b', action: 'remove', desired, plan: planRulesets({ desired, existing, remove: true }) });
    const t2 = approvalTarget({ repo: 'a/b', action: 'remove', desired, plan: planRulesets({ desired, existing: [asGitHub(branchRuleset(st), 9)], remove: true }) });
    assert.notEqual(t1, t2);
  });

  // parity: (c) --repo a/b vs. výchozí repo → různé cíle (repo je v cíli)
  test('(c) --repo a/b vs. the default repo -> different targets (the repo is in the target)', async () => {
    const gd = spy(false); const gb = spy(false);
    await main(['--apply'], { ...capture(), root: project(), api: fakeApi().api, adapters, requireApproval: gd });
    await main(['--apply', '--repo', 'a/b'], { ...capture(), root: project(), api: fakeApi().api, adapters, requireApproval: gb });
    assert.match(gd.calls[0].target, /^acme\/demo\//);
    assert.match(gb.calls[0].target, /^a\/b\/all\/apply\//);
    assert.notEqual(gd.calls[0].target, gb.calls[0].target);
  });

  // parity: (d) změněný desired (jiná povinná kontrola) → jiné sha8; desiredRulesets je deterministický
  test('(d) a changed desired (another required check) -> another sha8; desiredRulesets is deterministic', () => {
    const st = loadRulesetSettings(project());
    assert.equal(JSON.stringify(desiredRulesets(st)), JSON.stringify(desiredRulesets(st)));
    const desired = desiredRulesets(st);
    const changed = structuredClone(desired);
    changed[0].rules.find((r) => r.type === 'required_status_checks').parameters.required_status_checks.push({ context: 'Another check' });
    const base = approvalTarget({ repo: 'acme/demo', action: 'apply', desired, plan: [] });
    const other = approvalTarget({ repo: 'acme/demo', action: 'apply', desired: changed, plan: [] });
    assert.equal(base.split('/').slice(0, 4).join('/'), other.split('/').slice(0, 4).join('/'));
    assert.notEqual(base.split('/')[4], other.split('/')[4]);
    assert.equal(base, approvalTarget({ repo: 'acme/demo', action: 'apply', desired: desiredRulesets(st), plan: [] }));
  });

  // parity: (e) plán vše „same“ → exit 0, requireApproval nezavolán, žádný zápis
  test('(e) every action "same" -> exit 0, requireApproval not called, no write', async () => {
    const root = project(); const st = loadRulesetSettings(root);
    const same = [asGitHub(branchRuleset(st), 1), asGitHub(tagRuleset(st), 2)];
    const gate = spy(true); const a = fakeApi(same); const c = capture();
    assert.equal(await main(['--apply'], { ...c, root, api: a.api, adapters, requireApproval: gate }), 0);
    assert.equal(gate.calls.length, 0);
    assert.deepEqual(writes(a.calls), []);
    assert.match(c.out.join('\n'), /Nothing to change/);
    const r = fakeApi(); const gr = spy(true);
    assert.equal(await main(['--remove'], { ...capture(), root, api: r.api, adapters, requireApproval: gr }), 0, 'remove without rulesets = nothing to delete');
    assert.equal(gr.calls.length, 0);
  });

  // parity: (f) chyba fetchExisting → exit 4, requireApproval nezavolán
  test('(f) fetchExisting error -> exit 4, requireApproval not called', async () => {
    for (const mode of ['--apply', '--remove']) {
      const gate = spy(true);
      const api = async () => { throw new Error('HTTP 502'); };
      assert.equal(await main([mode], { ...capture(), root: project(), api, adapters, requireApproval: gate }), 4, mode);
      assert.equal(gate.calls.length, 0, mode);
    }
  });

  // parity: (g) zamítnuté schválení → žádný POST / PUT / DELETE
  test('(g) a denied approval -> no POST / PUT / DELETE', async () => {
    const root = project(); const st = loadRulesetSettings(root);
    for (const [mode, existing] of [['--apply', []], ['--apply', [asGitHub({ ...branchRuleset(st), enforcement: 'evaluate' }, 7)]], ['--remove', [asGitHub(branchRuleset(st), 7)]]]) {
      const a = fakeApi(existing); const gate = spy(false);
      assert.equal(await main([mode], { ...capture(), root, api: a.api, adapters, requireApproval: gate }), 2, mode);
      assert.equal(gate.calls.length, 1);
      assert.deepEqual(writes(a.calls), [], mode);
    }
  });

  // parity: (h) --dry-run a --json schválení nevolají, --json ani API; dry-run ukáže cíl apply i rollbacku
  test('(h) --dry-run and --json do not call the approval, --json not even the API; dry-run shows the apply and the rollback target', async () => {
    const root = project(); const st = loadRulesetSettings(root);
    const gate = spy(true);
    assert.equal(await main(['--json'], { ...capture(), root, api: boomApi, requireApproval: gate }), 0);
    const c = capture(); const a = fakeApi([asGitHub({ ...branchRuleset(st), enforcement: 'evaluate' }, 7)]);
    assert.equal(await main(['--dry-run'], { ...c, root, api: a.api, requireApproval: gate }), 0);
    assert.equal(gate.calls.length, 0);
    assert.deepEqual(writes(a.calls), []);
    const text = c.out.join('\n');
    assert.match(text, /Approval: \/schvaluji ruleset-apply acme\/demo\/all\/apply\/[0-9a-f]{8}\n/);
    assert.match(text, /Rollback \(--remove\): \/schvaluji ruleset-apply acme\/demo\/all\/remove\/[0-9a-f]{8}\n/);
  });

  // parity: (i) cíl projde normalizeTarget(name) z approval.mjs beze změny (malá písmena, bez dvojtečky)
  test('(i) the target passes the approval target kind `name` unchanged (lower case, no colon)', () => {
    const root = project(); const st = loadRulesetSettings(root);
    const desired = desiredRulesets(st);
    const existing = [asGitHub(branchRuleset(st), 1)];
    for (const [repo, only] of [['Acme/Demo', ''], ['Acme/Demo', 'branch'], ['a.b/c-d', 'tags']]) {
      for (const action of ['apply', 'remove']) {
        const plan = planRulesets({ desired, existing, remove: action === 'remove' });
        const t = approvalTarget({ repo, only, action, desired, plan });
        assert.equal(t, t.toLowerCase());
        assert.match(t, TARGET_NAME, t);
        assert.ok(!t.includes('..') && !t.includes(':'), t);
      }
    }
    assert.throws(() => approvalTarget({ repo: 'a/b', action: 'delete', desired, plan: [] }), /unknown action/);
  });
});

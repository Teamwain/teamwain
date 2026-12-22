// wizard/js/server.js — "Do you have a server?" part of the last wizard step (T69b1, #670): the steps and the ONE copyable command that makes the runner installer (`teamwain server script`).
// Pure data and functions (no DOM, no network, no storage); the same file runs in the browser (window.WizardServer) and in the tests (CommonJS). Texts: locales/<lang>/wizard.json (`server.*`).
// The wizard is a standalone package and must not import core/: LABEL and RUNNER_VERSION mirror DEFAULTS of core/server/simple-runner.mjs (a test compares them).
// No real hash or token is ever produced: the hashes are placeholders the person replaces; the registration token is typed into the script on the server (hidden prompt), never into a command line.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WizardServer = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** Same shape as notoken.js, but a `.` or `..` part is refused too (`../x`); anything else gives '' (nothing is copied). */
  var REPO_RE = /^(?!\.{1,2}\/)[\w.-]+\/(?!\.{1,2}$)[\w.-]+$/;
  var LABEL = 'teamwain-ci';
  var RUNNER_VERSION = '2.339.0';
  var HASH_X64 = 'HASH_X64';
  var HASH_ARM64 = 'HASH_ARM64';
  // The line a project's own CI job uses (same as .github/workflows/ci.yml; a test compares it) and the repository variable that moves it to the runner. Teamwain's own jobs (gates, control, deploy) stay GitHub-hosted until the JIT pool (T69b2).
  var RUNS_ON_LINE = "runs-on: ${{ fromJSON(vars.CI_RUNS_ON || '\"ubuntu-24.04\"') }}";
  var CI_RUNS_ON = '["self-hosted","' + LABEL + '"]';
  var SCRIPT_FILE = 'runner.sh';
  var STEPS_YES = ['server.yes.step1', 'server.yes.step2', 'server.yes.step3', 'server.yes.step4', 'server.yes.step5'];
  var STEPS_NO = ['server.no.step1'];

  function releaseUrl() { return 'https://github.com/actions/runner/releases/tag/v' + RUNNER_VERSION; }

  /** `hasServer`: true / false (anything else = not answered yet: no steps). `lang` is accepted for the caller's convenience; the texts come from the catalog. */
  function serverPlan(o) {
    o = o || {};
    var plan = { steps: [], command: '', releaseUrl: '', runsOnLine: RUNS_ON_LINE, ciRunsOn: CI_RUNS_ON, vars: { version: RUNNER_VERSION, label: LABEL, runsOn: RUNS_ON_LINE, ciRunsOn: CI_RUNS_ON, script: SCRIPT_FILE } };
    if (o.hasServer === false) { plan.steps = STEPS_NO.slice(); return plan; }
    if (o.hasServer !== true) return plan;
    plan.steps = STEPS_YES.slice();
    plan.releaseUrl = releaseUrl();
    if (typeof o.repo === 'string' && REPO_RE.test(o.repo)) {
      plan.command = 'npx github:teamwain/teamwain server script --repo ' + o.repo + ' --runner-sha256-x64 ' + HASH_X64 + ' --runner-sha256-arm64 ' + HASH_ARM64 + ' --out ' + SCRIPT_FILE;
    }
    return plan;
  }

  var MANUAL_BY_STATUS = { 404: 'off', 409: 'app-permission', 403: 'forbidden' };

  /** T69b2b: the answer of `api.runnerToken` (`{ token, expiresAt }`) or its error (`.status`) -> what the page shows. Anything but a token (or a 404/409/403) is `manual/error`; the manual step stays as it is. */
  function runnerTokenView(result) {
    if (result && typeof result.token === 'string' && result.token) return { kind: 'token', token: result.token, expiresAt: typeof result.expiresAt === 'string' ? result.expiresAt : '' };
    return { kind: 'manual', reason: (result && MANUAL_BY_STATUS[result.status]) || 'error' };
  }

  /** `HH:MM` (local time) of an ISO timestamp; '' when it is not a date. */
  function expiryTime(iso) {
    var d = new Date(iso);
    if (!iso || isNaN(d.getTime())) return '';
    return ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }

  /** T69b2b: forget the token and invalidate any request still in flight (its late answer is dropped). */
  function dropRunnerToken(state) { state.runnerReq = (state.runnerReq || 0) + 1; state.runnerToken = null; state.runnerNote = ''; state.runnerBusy = false; }
  /** T69b2b: ask for the token; the answer is used only if no step change (`dropRunnerToken`) happened meanwhile. Memory only: `state` is never stored. */
  function requestRunnerToken(state, api, repo, repaint) {
    if (!repo || state.runnerBusy) return;
    var id = state.runnerReq = (state.runnerReq || 0) + 1;
    state.runnerBusy = true; state.runnerNote = ''; repaint();
    api.runnerToken(repo).then(function (r) { return r; }, function (e) { return e; }).then(function (r) {
      if (state.runnerReq !== id) return;
      state.runnerBusy = false; state.runnerToken = runnerTokenView(r); repaint();
    });
  }
  return { dropRunnerToken: dropRunnerToken, requestRunnerToken: requestRunnerToken, runnerTokenView: runnerTokenView, expiryTime: expiryTime, LABEL: LABEL, RUNNER_VERSION: RUNNER_VERSION, HASH_X64: HASH_X64, HASH_ARM64: HASH_ARM64, SCRIPT_FILE: SCRIPT_FILE, RUNS_ON_LINE: RUNS_ON_LINE, CI_RUNS_ON: CI_RUNS_ON, STEPS_YES: STEPS_YES, STEPS_NO: STEPS_NO, serverPlan: serverPlan };
});

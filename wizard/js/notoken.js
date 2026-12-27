// wizard/js/notoken.js — the "no token" path of the last wizard step (T71d, #649): steps per provider and the generated text of the Claude task.
// Pure data and functions (no DOM, no network, no storage); the same file runs in the browser (window.WizardNoToken) and in the tests (CommonJS). Texts live in locales/<lang>/wizard.json (`notoken.*`).
// The dispatcher side (labels, `@codex` comment) is adapters/sessions-github-events/lib/triggers.mjs; a test pins the labels below to it.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WizardNoToken = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** Same shapes as triggers.mjs (ROLE_RE, LABEL_RE) and the repository check of the wizard; anything else gives '' (nothing is copied). */
  var REPO_RE = /^(?!\.{1,2}\/)[\w.-]+\/(?!\.{1,2}$)[\w.-]+$/;
  var ROLE_RE = /^[a-z][a-z0-9-]{0,39}$/;
  var LABEL_RE = /^[A-Za-z0-9][A-Za-z0-9:._ -]{0,49}$/;
  var ROLES = ['implementator', 'opravar'];
  /** Labels the dispatcher uses by default (mirror of DEFAULT_LABELS / DEFAULT_JULES_LABEL; a test compares them). Passed in by the caller when a project changes them. */
  var DEFAULT_LABELS = { implementator: 'prompt:pripraveno', opravar: 'needs-fix' };
  var JULES_LABEL = 'jules';
  var CODEX_MAX = 500;
  /** Wizard choice (`AIS` of model.js) -> provider id. Jules has no choice card: the wizard only shows its instructions (T59 G6, no adapter yet). */
  var PROVIDER_OF = { claude: 'claude', chatgpt: 'codex', copilot: 'copilot' };
  /** T83a (#812): the cards of the choice "which AI", in order. Google has no id in model.js (no adapter yet): it is only ever shown as "coming soon". */
  var AI_CARDS = ['claude', 'chatgpt', 'copilot', 'google'];
  /** T83a: choices a person cannot finish today: "coming soon", not selectable, no button. Their code stays; taking an id off this list brings its path back. */
  var SOON_CHOICES = ['chatgpt', 'copilot', 'google'];
  /**
   * One source for the UI and the parity test. `steps` = catalog keys; `needs` = what the person must have; `status`: `ready` = nothing known to be missing,
   * `unverified` = the behaviour of the provider is not confirmed yet (T71a: say "check the provider docs").
   */
  var NOTOKEN_PROVIDERS = [
    { id: 'claude', steps: ['notoken.claude.step1', 'notoken.claude.step2', 'notoken.claude.step3'], needs: 'app', status: 'unverified' },
    { id: 'codex', steps: ['notoken.codex.step1', 'notoken.codex.step2'], needs: 'cloud', status: 'unverified' },
    { id: 'copilot', steps: ['notoken.copilot.step1', 'notoken.copilot.step2', 'notoken.copilot.step3'], needs: 'relay', status: 'unverified' },
    { id: 'jules', steps: ['notoken.jules.step1', 'notoken.jules.step2'], needs: 'app', status: 'unverified' },
  ];
  /** Install pages of the provider apps. Empty until confirmed in the provider's documentation (not invented); the UI then shows the text without a button. */
  var APP_URLS = { claude: '', jules: '' };
  var ALLOWED_HOSTS = ['github.com'];
  /** Copilot relay (T71e1/T71f): the Worker path the person opens once, and the shape of a Worker origin (https, no path; same as `copilot.relay` in the config schema). `backendUrl` is the wizard's own configuration (same trust as the API base), so only the shape is checked. */
  var RELAY_PATH = '/api/copilot/authorize'; // also the path of `plan.authorizeEndpoint` and of the POST in api.js
  var ORIGIN_RE = /^https:\/\/([a-z0-9.-]+)(:(?!443$)[0-9]{1,5})?$/;

  /** T71g: the values of `#copilot=<value>` the Worker redirects to (mirror of COPILOT_RESULTS in worker/src/copilot.mjs; a test compares them), and the limits of the check of the original tab. */
  var COPILOT_RESULTS = ['ok', 'denied', 'off', 'expired', 'failed'];
  var STATUS_GAP_MS = 3000;
  var STATUS_WINDOW_MS = 10 * 60 * 1000;

  function str(v) { return typeof v === 'string' ? v : ''; }
  function provider(id) { return NOTOKEN_PROVIDERS.filter(function (p) { return p.id === id; })[0] || null; }

  /** `kind` = `claude` | `jules`; '' when unknown, not https or the host is not on the list. */
  function githubAppUrl(kind) {
    var u = Object.prototype.hasOwnProperty.call(APP_URLS, kind) ? APP_URLS[kind] : '';
    var m = /^https:\/\/([a-z0-9.-]+)\/[^\s]*$/.exec(u);
    return m && ALLOWED_HOSTS.indexOf(m[1]) >= 0 ? u : '';
  }

  /** Origin of the Worker from the wizard config (`backendUrl`); '' when it is not a plain https origin (no path, no credentials). */
  function relayOrigin(url) {
    var o = str(url).replace(/\/+$/, '');
    return ORIGIN_RE.test(o) ? o : '';
  }

  /** The `teamwain.config.json` fragment for Copilot through the relay; '' for an invalid origin. */
  function copilotSnippet(origin) {
    var o = relayOrigin(origin);
    return o ? JSON.stringify({ adapterOptions: { 'sessions-github-events': { provider: 'copilot', copilot: { relay: o } } } }, null, 2) : '';
  }

  /** The task text for the "Copy" button. `tr(key, vars)` = the catalog lookup of the chosen language. '' for any invalid input (no exception). */
  function claudeRoutineText(o) {
    o = o || {};
    var role = str(o.role) || 'implementator';
    var label = str(o.label) || DEFAULT_LABELS[role] || '';
    if (!REPO_RE.test(str(o.repo)) || !ROLE_RE.test(role) || ROLES.indexOf(role) < 0 || !LABEL_RE.test(label) || typeof o.tr !== 'function') return '';
    var text = str(o.tr('notoken.claude.text', { repo: o.repo, role: role, label: label }));
    return /[\u0000-\u001f\u007f]/.test(text) || text.indexOf('{') >= 0 ? '' : text;
  }

  /** `@codex <prompt>` for a manual try; '' when the prompt is missing, too long or the role is invalid. */
  function codexCommentText(o) {
    o = o || {};
    var prompt = o.prompts && ROLE_RE.test(str(o.role)) ? str(o.prompts[o.role]) : '';
    return prompt && prompt.length <= CODEX_MAX ? '@codex ' + prompt : '';
  }

  function julesLabel(options) {
    var l = options && options.jules ? str(options.jules.label) : '';
    return LABEL_RE.test(l) ? l : JULES_LABEL;
  }

  /**
   * What render.js shows under the main button of the last step. `choice` = the wizard choice (`claude` | `chatgpt` | `copilot`), `state` = { repo, lang, labels?, tr }.
   * Only Claude has `copyText`; Copilot has `authorizeAction` (a button, not a link: the ticket link needs a Bearer call) and `snippet` instead (relay, no personal token); both are '' when the Worker origin is unknown.
   */
  function noTokenPlan(choice, state) {
    state = state || {};
    var p = provider(PROVIDER_OF[choice]);
    if (!p) return null;
    var label = state.labels && state.labels.implementator ? state.labels.implementator : DEFAULT_LABELS.implementator;
    var plan = { provider: p.id, status: p.status, steps: p.steps.slice(), vars: { label: label, jules: julesLabel(state) }, advancedKey: 'notoken.advanced', verifyKey: p.status === 'unverified' ? 'notoken.verify' : '' };
    if (p.id === 'claude') {
      plan.copyText = claudeRoutineText({ repo: state.repo, role: 'implementator', label: label, tr: state.tr });
      plan.appUrl = githubAppUrl('claude');
    }
    if (p.id === 'copilot') {
      var origin = relayOrigin(state.backendUrl);
      plan.authorizeEndpoint = origin ? origin + RELAY_PATH : '';
      plan.authorizeAction = origin ? 'copilot-authorize' : '';
      plan.snippet = copilotSnippet(origin);
    }
    return plan;
  }

  /** Notes (catalog keys) for the failed answers of `POST /api/copilot/authorize`; 404 = relay off at the operator, 401 = session over, 400/403/409 = repo / admin / app. */
  function authorizeNote(err) {
    var st = err && err.status;
    return st === 404 ? 'notoken.copilot.off' : st === 401 ? 'notoken.copilot.signin' : st === 400 || st === 403 || st === 409 ? 'notoken.copilot.denied' : 'notoken.copilot.failed';
  }

  /**
   * Click on "Allow Copilot assignment". `tab` = a window opened synchronously by the click handler (popup blockers); `api.copilotAuthorize(repo)` -> { url }.
   * The tab goes to `url` only when it is on the Worker origin of the config at the relay path; otherwise (or on any error) it is closed. Resolves to a note key ('' = opened).
   */
  function authorizeCopilot(o) {
    o = o || {};
    var tab = o.tab;
    var done = function (note) { if (note && tab && typeof tab.close === 'function') tab.close(); return note; };
    var origin = relayOrigin(o.backendUrl);
    if (!origin || REPO_RE.test(str(o.repo)) === false || !o.api || typeof o.api.copilotAuthorize !== 'function') return Promise.resolve(done('notoken.copilot.failed'));
    if (!tab) return Promise.resolve('notoken.copilot.popup'); // window.open was blocked: nothing was sent
    return Promise.resolve().then(function () { return o.api.copilotAuthorize(o.repo, RELAY_PATH); }).then(function (r) {
      var url = r && typeof r.url === 'string' ? r.url : '';
      if (url.indexOf(origin + RELAY_PATH + '?') !== 0 || /[\s\u0000-\u001f]/.test(url)) return done('notoken.copilot.failed');
      tab.location.href = url;
      return '';
    }, function (err) { return done(authorizeNote(err)); });
  }

  /** `#copilot=<value>` -> the value when it is one of COPILOT_RESULTS, else '' (anything else is ignored: a normal start). */
  function copilotResult(hash) {
    var m = /^#copilot=([a-z]{1,10})$/.exec(str(hash));
    return m && COPILOT_RESULTS.indexOf(m[1]) >= 0 ? m[1] : '';
  }

  /** Catalog keys of the stand-alone page of the new tab (no sign-in, no Worker call); '' for an unknown value. */
  function copilotReturnKeys(result) {
    return COPILOT_RESULTS.indexOf(result) >= 0 ? { title: 'notoken.copilot.return.title', text: 'notoken.copilot.return.' + result } : null;
  }

  /**
   * The check of the original tab (T71g): `start()` after the new tab was opened, `check()` on every return to the page. At most one `api.copilotStatus(repo)` per 3 s, none later than 10 min after `start()`
   * and none after `authorized`. check() resolves to a note key, or `null` = nothing to change (throttled, finished, network error, or an answer that says nothing new). `o.now` = clock (tests).
   */
  function createCopilotWatch(o) {
    o = o || {};
    var now = typeof o.now === 'function' ? o.now : Date.now;
    var startedAt = null;
    var lastCall = null;
    var busy = false;
    var done = false;
    return {
      start: function () { startedAt = now(); lastCall = null; done = false; },
      check: function () {
        var t = now();
        if (startedAt === null || done || busy || t - startedAt > STATUS_WINDOW_MS || (lastCall !== null && t - lastCall < STATUS_GAP_MS)) return Promise.resolve(null);
        if (REPO_RE.test(str(o.repo)) === false || !o.api || typeof o.api.copilotStatus !== 'function') return Promise.resolve(null);
        lastCall = t; busy = true;
        return Promise.resolve().then(function () { return o.api.copilotStatus(o.repo); }).then(function (r) {
          busy = false;
          if (r && r.authorized === true) { done = true; return 'notoken.copilot.allowed'; }
          return null;
        }, function (err) {
          busy = false;
          var st = err && err.status;
          if (st === 401 || st === 403 || st === 404) { done = true; return authorizeNote(err); } // relay off / session over / not yours: the known notes; a network error changes nothing
          return null;
        });
      },
    };
  }

  /** The two buttons of Copilot for app.js: `authorize` (the click) and `check` (every return to the page). `env()` -> { api, backendUrl }. */
  function createGlue(state, env, paint) {
    var watch = null;
    return {
      /** T71f: the tab is opened synchronously in the click (popup blockers), then pointed at the one-use link of the Worker (checked against the config origin) or closed. */
      authorize: function () {
        if (state.copilotBusy) return; // double click: one tab only
        state.copilotBusy = true;
        var tab = null, e = env();
        try { tab = window.open('about:blank', '_blank'); if (tab) tab.opener = null; } catch (x) { tab = null; }
        var repo = state.login && state.project.name ? e.repo || state.login + '/' + state.project.name : '';
        authorizeCopilot({ api: e.api, repo: repo, backendUrl: e.backendUrl, tab: tab }).then(function (note) {
          state.copilotBusy = false; state.notokenNote = note; paint();
          if (!note) { watch = createCopilotWatch({ api: e.api, repo: repo }); watch.start(); } // the tab opened: look at the status when the person comes back
        });
        paint(); // the button is disabled while the request runs
      },
      /** T71g: ask the Worker whether the permission arrived (throttled and time-boxed by the watch); a network error changes nothing. */
      check: function () {
        if (!watch) return;
        watch.check().then(function (note) {
          if (!note) return;
          if (note === 'notoken.copilot.allowed') state.copilotAllowed = true;
          state.notokenNote = note; paint();
        });
      },
    };
  }

  return { createGlue: createGlue, AI_CARDS: AI_CARDS, SOON_CHOICES: SOON_CHOICES, COPILOT_RESULTS: COPILOT_RESULTS, STATUS_GAP_MS: STATUS_GAP_MS, STATUS_WINDOW_MS: STATUS_WINDOW_MS, copilotResult: copilotResult, copilotReturnKeys: copilotReturnKeys, createCopilotWatch: createCopilotWatch, NOTOKEN_PROVIDERS: NOTOKEN_PROVIDERS, PROVIDER_OF: PROVIDER_OF, DEFAULT_LABELS: DEFAULT_LABELS, JULES_LABEL: JULES_LABEL, ROLES: ROLES, ALLOWED_HOSTS: ALLOWED_HOSTS, relayOrigin: relayOrigin, copilotSnippet: copilotSnippet, githubAppUrl: githubAppUrl, claudeRoutineText: claudeRoutineText, codexCommentText: codexCommentText, julesLabel: julesLabel, noTokenPlan: noTokenPlan, authorizeCopilot: authorizeCopilot, authorizeNote: authorizeNote };
});

// wizard/js/api.js — the ONE interface to the backend of the wizard (T28c, #467; the backend is T28d, #473). Two implementations of the same contract: `createApi` (real) and `createDemoApi` (`?demo=1`, no network).
// Contract = the code of the backend (worker/src/app.mjs, projects.mjs, session.mjs); a test runs THIS file against that Worker (scripts/wizard/__tests__/contract.test.mjs):
//   POST /api/session {code} -> {token}                       (the code comes in the URL fragment after the OAuth return; no cookie, the token goes in `Authorization: Bearer`)
//   GET  /api/login[?account=other] -> redirect to GitHub     (navigation, not a fetch; `other` = GitHub asks which account)
//   POST /api/logout         -> 204                           (the server forgets the sign-in)
//   GET  /api/install[?target=[&repo=]] -> redirect to the install page of the app with `state` (navigation; its address is `installUrl` of lookup - the page never builds it itself; without `repo` the person picks the repository on GitHub)
//   POST /api/make {repo}    -> {repo}                        (T125: our server makes the project; `repo` = the name, or `company/name` while the projects of companies are on; maybe under a name with a number; 409 `make-busy` = the first request of this click is still at work, `make-changed` = the right was taken back meanwhile, `make-refused` / `make-names` = the person does it by hand)
//   GET  /api/projects/:repo/picture -> {picture, look}   (the small picture of the app for the gallery, or the drawing of its plan: worker/src/picture.mjs)
//   GET  /api/me             -> {login, uid} | 401            (uid = the number of the account, T101h; + invited: true|false when only invited people are let in, T92n; then any other route may answer 403 `not-invited`; + companies: true for a person of a company in the trial, T288)
//   GET  /api/mine           -> {projects: ['stock', 'firm/orders'], apps: [{at, changed}], installationId, more}   (T261; `apps` in the same order: worker/src/mine.mjs; the projects of the person our app was let into, what waits for them first; the wizard keeps the list in memory only)
//   POST /api/invite {code}  -> {invited: true} | 403 `invite-invalid` | 503   (T92p: the ONLY place the code of an invitation is sent to)
//   GET  /api/projects/:repo/lookup   -> {exists, fromTemplate, appInstalled, installUrl, scope: 'selected'|'all'|null, installationId, private}   (+ installed: true|false when the server lends the access of T73h: the software is set up; aiConnected: true only when the AI is known to be connected, T73f; there is no such project: make = now | install | allow, T125)
//   POST /api/projects {repo, answers}  -> {url}              (does NOT create the repository, /api/make does; opens the install issue; ANY other key of the body = 400)
//   POST /api/copilot/authorize {repo} -> {url}               (T71f: one-use link of the Copilot relay; 404 = relay off; the page opens `url` in a tab)
//   POST /api/runner/registration-token {repo} -> {token, expiresAt}   (T69b2b: short-lived (about 1 h) registration token of a self-hosted runner; 404 = off, 409 = App lacks the permission, 403 = not an admin; the page never stores it)
//   GET  /api/copilot/status?repo=owner/name -> {authorized}   (T71g: does the relay hold a record for the repository; 404 = relay off, 403 = not yours)
//   GET  /api/projects/:repo/progress -> {steps:[{id,state}], pulpitUrl, [expiresIn], [filesUrl]}   (filesUrl, CH17: the setup files are not in the project yet, the person confirms them at this address; `lookup` of an installed project has it too; expiresIn, T157: all is done and the sign-in only waits for the plan: `progress`, `handover` and `logout` of that project, anything else = 401 `session-closing`)   ids: repo, issue, install, secret (the Claude path: `ai` instead of `secret`); states: pending | running | done | failed
//   POST /api/projects/:repo/handover {[privateOnly], [changes]} -> {token, [changes], [accept]}         (T73h: access to the issues of that ONE project, for predat.js only; it is never stored; 404 = off on the server, 409 app-not-installed; CH13: `changes` 'read' | 'write' = also its changes; the answer `changes: false` = GitHub did not give them, `accept` = the installation where the person can agree to it)
//   DELETE /api/projects/:repo/handover {token} -> 204        (T73h: takes that access back; the session goes on)
// `:repo` is the repository NAME (the owner is the login of the session; the backend also takes `owner/name` of that same login). No call carries a starting code of a routine (T78a).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WizardApi = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var SESSION_KEY = 'teamwain.wizard.session';
  /** T157: who is signed in, kept next to the sign-in only while it waits for the plan: a page loaded again then cannot ask the server (`me`). */
  var WHO_KEY = 'teamwain.wizard.who';
  var STEP_IDS = ['repo', 'issue', 'install', 'secret'];

  /** The longest wait for one answer: a silent server is an error the page can say, and its questions do not pile up. */
  var LIMIT_MS = 30000;
  /** The sign-out: the person goes on without its answer too, so they do not wait long for it. */
  var LOGOUT_LIMIT_MS = 5000;

  /** CH56: where the sign-in is kept: one for all the tabs of this browser (localStorage), so a new tab does not ask again. One from before stays in its tab. Nothing but the signed number of the sign-in is there, never an access to GitHub. */
  function storageOf(win) {
    var shared = /\.github\.io$/i.test((win.location || {}).hostname || ''); // every site of that owner has the same storage there, so the sign-in stays in its tab
    var area = function (name, work) { if (shared && name === 'localStorage') return null; try { return work(win[name]); } catch (e) { return null; } }, BOTH = ['localStorage', 'sessionStorage'];
    return {
      getItem: function (key) { return area(BOTH[0], function (s) { return s.getItem(key); }) || area(BOTH[1], function (s) { return s.getItem(key); }); },
      setItem: function (key, value) { var kept = area(BOTH[0], function (s) { s.setItem(key, value); return true; }); area(BOTH[1], function (s) { if (kept) s.removeItem(key); else s.setItem(key, value); }); },
      removeItem: function (key) { BOTH.forEach(function (name) { area(name, function (s) { s.removeItem(key); }); }); },
    };
  }

  /** `code` = the fixed error code of the backend (`{ error: 'already-started' }`), '' when the answer had none. It never holds a value of the request. */
  function ApiError(status, message, code) { var e = new Error(message || 'http ' + status); e.status = status; e.code = code || ''; return e; }

  /** @param {{ base?: string, fetch?: Function, storage?: object }} o `base` = origin of the backend ('' = same origin); `win` = the window whose storage keeps the sign-in, or `storage` = a sessionStorage-like object (both optional); `limitMs`; `onNotInvited()` = the invitation was taken back meanwhile */
  function createApi(o) {
    var base = String((o && o.base) || '').replace(/\/+$/, '');
    var doFetch = (o && o.fetch) || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    var storage = (o && o.storage) || (o && o.win ? storageOf(o.win) : undefined);
    var token = null, closing = false, who = null;
    try { token = storage ? storage.getItem(SESSION_KEY) : null; } catch (e) { token = null; }

    function call(method, path, body, extra, limit, by) { // `by` = another sign-in than the one of this tab
      var headers = { Accept: 'application/json' };
      if (token) headers.Authorization = 'Bearer ' + token;
      if (by) headers.Authorization = 'Bearer ' + by;
      var init = { method: method, headers: headers, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' };
      if (extra) Object.assign(init, extra);
      var stop = init.signal ? null : new AbortController(), late = stop && setTimeout(function () { stop.abort(); }, limit || (o && o.limitMs) || LIMIT_MS);
      if (stop) init.signal = stop.signal; // a caller with a limit of its own (predat.js) keeps it
      var ended = function () { clearTimeout(late); };
      if (body !== undefined) { headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
      var answer = doFetch(base + path, init).then(function (res) {
        if (res.status === 204) return null;
        if (!res.ok) {
          return res.json().then(function (b) { return b && typeof b.error === 'string' ? b.error : ''; }, function () { return ''; }).then(function (code) { if (code === 'not-invited' && o && o.onNotInvited) o.onNotInvited(); throw ApiError(res.status, '', code); });
        }
        return res.json();
      });
      answer.then(ended, ended);
      return answer;
    }
    function put(key, value) { try { if (storage) { if (value === null) storage.removeItem(key); else storage.setItem(key, value); } } catch (e) { /* kept in memory only */ } }
    function kept() { try { return storage ? storage.getItem(SESSION_KEY) : null; } catch (e) { return null; } }
    /** Only its own sign-in: meanwhile somebody else may have signed in in another tab. */
    function forget() { if (kept() === token) { put(SESSION_KEY, null); put(WHO_KEY, null); } token = who = null; closing = false; }
    /** Who it was when the sign-in began to wait for the plan, or null. */
    function known() { try { var w = JSON.parse(storage.getItem(WHO_KEY)); return w && typeof w.login === 'string' && w.login ? { login: w.login, uid: w.uid } : null; } catch (e) { return null; } }
    /** Ends the sign-in here at once, then on the server: whoever closes the page, or another tab that looks meanwhile, finds nobody signed in. A server that does not answer keeps nobody either. */
    function signOut() { var mine = token, ask = function () { return call('POST', '/api/logout', {}, { keepalive: true }, LOGOUT_LIMIT_MS, mine); }; forget(); return ask().catch(function (e) { if (e && (e.status >= 500 || e.name === 'TypeError')) return ask(); }).then(function () {}, function () {}); } // a write without a body is refused (415)
    var repoPath = function (repo) { return '/api/projects/' + encodeURIComponent(repo); };

    // another tab signed out, or somebody else signed in there: this one shows nothing of the person before
    if (o && o.win && o.win.addEventListener) o.win.addEventListener('storage', function (e) {
      var other = kept(), me = who, again = function () { o.win.location.reload(); };
      if (!token || (e.key !== SESSION_KEY && e.key !== null) || other === token) return;
      if (!other || !me) return again();
      call('GET', '/api/me', undefined, null, 0, other).then(function (r) { if (r && r.login === me.login && r.uid === me.uid) token = other; else again(); }, again); // the same person signed in once more: nothing written here is lost
    });

    return {
      demo: false,
      loginUrl: function () { return base + '/api/login'; },
      startUrl: function () { return base + '/api/install'; }, // T125: GitHub installs our app and signs the person in on one page
      hasSession: function () { return !!token; },
      /** The code from the fragment -> a session token kept in memory (and in the storage of the browser); the caller clears the fragment before this. */
      exchangeCode: function (code) {
        return call('POST', '/api/session', { code: code }).then(function (r) {
          if (!r || typeof r.token !== 'string' || !r.token) throw ApiError(502, 'no token');
          var before = kept() || token; who = null; closing = false; put(WHO_KEY, null); token = r.token; put(SESSION_KEY, token);
          if (before && before !== token) call('POST', '/api/logout', {}, { keepalive: true }, LOGOUT_LIMIT_MS, before).catch(function () {}); // a new sign-in ends the one before, or its record would wait on the server until its end
          return true;
        });
      },
      me: function () {
        return call('GET', '/api/me').then(function (r) { who = r && r.login ? r : null; return who; }, function (e) {
          if (e && e.code === 'session-closing' && known()) { closing = true; return known(); }
          if (e && e.status === 401) { forget(); return null; }
          throw e;
        });
      },
      invite: function (code) { return call('POST', '/api/invite', { code: code }); },
      /** T92v (#1079): ends the sign-in here and on the server and gives the address where GitHub asks for another account. A server that does not answer keeps nobody here. */
      otherAccount: function () {
        return signOut().then(function () { return base + '/api/login?account=other'; });
      },
      signOut: signOut,
      /** T157: does the sign-in only wait for the plan? */
      closing: function () { return closing; },
      lookup: function (repo, signal) { return call('GET', repoPath(repo) + '/lookup', undefined, signal && { signal: signal }); },
      picture: function (repo) { return call('GET', '/api/projects/' + encodeURIComponent(repo) + '/picture'); },
      mine: function () { return call('GET', '/api/mine').then(function (r) { if (!r || !Array.isArray(r.projects)) throw ApiError(502, 'no list'); return r; }); },
      makeProject: function (repo) { return call('POST', '/api/make', { repo: repo }); },
      createProject: function (repo, answers) { return call('POST', '/api/projects', { repo: repo, answers: answers }, { keepalive: true }); }, // keepalive: a page loaded again in this moment does not cancel it (draft.js sentBefore then finds the installation)
      copilotAuthorize: function (repo, path) { return call('POST', path || '/api/copilot/authorize', { repo: repo }); }, // `path` = the plan's relay path (notoken.js)
      runnerToken: function (repo) { return call('POST', '/api/runner/registration-token', { repo: repo }); },
      copilotStatus: function (repo) { return call('GET', '/api/copilot/status?repo=' + encodeURIComponent(repo)); },
      progress: function (repo) { return call('GET', repoPath(repo) + '/progress').then(function (r) { if (r && r.expiresIn > 0) { closing = true; if (who) put(WHO_KEY, JSON.stringify({ login: who.login, uid: who.uid })); } return r; }); },
      handover: function (repo, signal, privateOnly, changes) { return call('POST', repoPath(repo) + '/handover', Object.assign({}, privateOnly ? { privateOnly: true } : {}, changes ? { changes: changes } : {}), { signal: signal }); }, // `privateOnly`: 409 `project-public` unless nobody else can read the project
      endHandover: function (repo, given, signal) { return call('DELETE', repoPath(repo) + '/handover', { token: given }, { keepalive: true, signal: signal }); }, // keepalive: it gets there even when the page is being closed
    };
  }

  /** The plan of the fake backend, in the shape of plan-text.js. */
  var DEMO_PLAN = { state: 'waiting', number: 5, url: 'https://github.com/demo-user/demo/issues/5', plan: {
    kind: 'plan', title: 'This is what we will build', does: ['Everybody books a meeting room for a day and an hour.', 'The manager sees which room is free.', 'Two people cannot book the same hour.'],
    areas: [{ name: 'Who gets in', text: 'Six people from sales, after they sign in.' }, { name: 'Your data', text: 'Name, room and time. Nothing goes to an AI.' }, { name: 'When something goes wrong', text: 'A deleted booking can be brought back for a week.' }, { name: 'Before you give it to people', text: 'A test that two people cannot take the same hour.' }],
    folds: [{ title: 'The order of the work', items: ['The list of rooms', 'Bookings', 'The overview for the manager'] }, { title: 'What it will not do', items: ['Payments'] }],
    rest: [], links: [], questions: [{ text: 'Who may cancel a booking of somebody else?', example: 'only the manager' }], yes: 'Yes, build it', print: '0a1b2c3d', whole: true, answers: true } };

  /** T156: the first step is finished and checked, in the shape of change.js. */
  var DEMO_PART = { state: 'ready', number: 9, step: 6, sha: 'a'.repeat(40), lang: 1, url: 'https://github.com/demo-user/demo/pull/9', text: ['You see all the rooms on one page and which one is free right now.'], app: '', said: '', back: true };

  /** T153: the steps of the fake plan, in the shape of plan-desk.js; the first one is `at`, the others wait behind it. */
  function demoSteps(at) {
    return { at: at === 'passed' ? 'ready' : at, why: at === 'waiting' ? 'The first step waits for you, because it is about who may sign in.' : '', change: '', part: at === 'review' ? DEMO_PART : null, list: DEMO_PLAN.plan.folds[0].items.map(function (title, i) { return { number: 6 + i, title: title, text: title, url: '', since: 0, state: i && at !== 'waiting' ? 'ready' : at === 'passed' ? 'done' : at }; }) };
  }

  /** The fake backend for development and tests: the same shapes, in memory, steps advance by calls (`o.lookupAfter`, `o.stepEvery`). Records what it was given in `calls`. */
  function createDemoApi(o) {
    var lookupAfter = (o && o.lookupAfter) || 2;
    var stepEvery = (o && o.stepEvery) || 1;
    var scenario = (o && o.scenario) || '';
    var base = String((o && o.base) || '').replace(/\/+$/, '');
    var lookups = 0;
    var polls = 0, plans = 0, answered = false, looks = 0, released = false, passed = false;
    var started = false; // the installation issue was opened (`createProject`): from then on the steps advance
    var chat = false; // the Claude path was asked for: the last step is `ai`, not `secret`
    // `?demo=1` (T100b, #1118): the walk waits for the hands of the person: a project exists after its button, our app is in it after the second one, and Claude answers a moment after it was opened
    var byHand = !!(o && o.byHand), hands = {}, AI_POLLS = 6;
    var api = {
      demo: true, closing: function () { return false; },
      calls: [],
      loginUrl: function () { return '#demo-login'; }, startUrl: function () { return '#demo-login'; },
      hasSession: function () { return true; },
      /** A press of a button that would lead to GitHub or Claude. true = it did, and the page must not leave. */
      byHand: function (action) { var known = ['open-create', 'open-install', 'open-claude', 'login'].indexOf(action) >= 0; if (known && !hands[action]) hands[action] = (action === 'open-install' ? lookups : polls) || 1; return known; },
      /** After a reload: what the person had pressed before. */
      resume: function (state) {
        var p = state.project;
        if (p.waiting && !p.ask || p.started) hands['open-create'] = 1;
        if (p.born) hands['open-create'] = hands['open-install'] = 1;
        if (p.started) { hands['open-install'] = 1; started = true; chat = p.startedAi === 'claude'; }
        if (state.claudeOpened) hands['open-claude'] = 1;
      },
      exchangeCode: function () { return Promise.resolve(true); },
      me: function () { return Promise.resolve(Object.assign({ login: 'demo-user' }, scenario === 'invited' || scenario === 'closed' ? { invited: scenario === 'invited' } : null)); }, // `closed` = nobody without an invitation
      signOut: function () { return Promise.resolve(); },
      otherAccount: function () { return Promise.resolve('#'); },
      invite: function (code) { api.calls.push(['invite', code]); return Promise.reject(ApiError(403, '', 'invite-invalid')); },
      lookup: function (repo) {
        api.calls.push(['lookup', repo]);
        lookups += 1;
        // scenarios of `?demo=1&scenario=` : `errors` = the first checks fail (network, then a 502), `expired` = 401, `all` = the app is installed on ALL repositories until the 3rd check after that
        if (scenario === 'expired') return Promise.reject(ApiError(401, '', 'unauthorized'));
        if (scenario === 'errors' && lookups <= 4) return Promise.reject(lookups === 4 ? ApiError(502, '', 'installation') : new Error('network'));
        var seen = byHand ? !!hands['open-create'] : lookups > lookupAfter - 1;
        var installed = byHand ? !!hands['open-install'] : lookups > lookupAfter;
        // a private repository is invisible (exists false) until the app is installed on it: the link then has no `repo`
        var tooWide = scenario === 'all' && installed && lookups <= (byHand ? hands['open-install'] : lookupAfter) + 5;
        return Promise.resolve(Object.assign(byHand && !seen ? { make: 'now' } : {}, {
          exists: seen, fromTemplate: seen, appInstalled: installed, private: seen && scenario !== 'public',
          installUrl: 'https://github.com/apps/teamwain-demo/installations/new?demo=1', scope: installed ? (tooWide ? 'all' : 'selected') : null, installationId: installed ? 99 : null,
        }));
      },
      picture: function (repo) { api.calls.push(['picture', repo]); return Promise.resolve({ picture: null, look: null }); },
      mine: function () { api.calls.push(['mine']); hands['open-create'] = hands['open-install'] = 1; return Promise.resolve({ projects: ['meeting-rooms', 'stock'], apps: [{ at: 'plan', changed: 1767168000000 }, { at: '', changed: 1766908800000 }], installationId: 99, more: false }); },
      makeProject: function (repo) { api.calls.push(['makeProject', repo]); hands['open-create'] = hands['open-install'] = lookups || 1; return new Promise(function (ok) { setTimeout(ok, byHand ? 1200 : 0, { repo: repo }); }); },
      createProject: function (repo, answers) { api.calls.push(['createProject', repo, answers]); started = true; chat = !!(answers && answers.aiMode === 'chat-task'); return Promise.resolve({ url: 'https://github.com/demo-user/' + repo + '/issues/1' }); },
      copilotAuthorize: function (repo) { api.calls.push(['copilotAuthorize', repo]); return Promise.resolve({ url: base + '/api/copilot/authorize?ticket=demo' }); },
      runnerToken: function (repo) { api.calls.push(['runnerToken', repo]); return Promise.resolve({ token: 'DEMO-NOT-A-REAL-TOKEN', expiresAt: new Date(Date.now() + 3600000).toISOString() }); },
      copilotStatus: function (repo) { api.calls.push(['copilotStatus', repo]); return Promise.resolve({ authorized: api.calls.some(function (c) { return c[0] === 'copilotAuthorize'; }) }); },
      handover: function (repo) { api.calls.push(['handover', repo]); return Promise.resolve({ token: 'DEMO-NOT-A-REAL-TOKEN' }); },
      endHandover: function (repo) { api.calls.push(['endHandover', repo]); return Promise.resolve(null); },
      /** T102b: the plan comes a moment after the last page; one question is not clear yet. */
      plan: function (repo) {
        api.calls.push(['plan', repo]); plans += 1;
        return Promise.resolve(answered ? { state: 'done', number: 5, url: DEMO_PLAN.url, steps: demoSteps(!released ? 'waiting' : passed ? 'passed' : (looks += 1) < 2 ? 'ready' : looks < 4 ? 'running' : 'review') } : plans < 2 ? { state: 'none', number: 5 } : DEMO_PLAN).then(function (r) { return scenario === 'update' ? Object.assign({}, r, { update: { version: 'v0.99.0', url: 'https://github.com/demo-user/' + String(repo).split('/').pop() + '/issues/9' } }) : r; }); // `update` = a new version of Teamwain waits
      },
      releaseSteps: function (repo, body) { api.calls.push(['releaseSteps', repo, body]); released = true; return Promise.resolve({ steps: demoSteps('ready') }); },
      answerChange: function (repo, body) { api.calls.push(['answerChange', repo, body]); passed = !body.note; return Promise.resolve({ part: Object.assign({}, DEMO_PART, { state: body.note ? 'fixing' : 'sent' }) }); },
      answerPlan: function (repo, body) { api.calls.push(['answerPlan', repo, body]); answered = true; return Promise.resolve({ url: DEMO_PLAN.url }); },
      progress: function (repo) {
        api.calls.push(['progress', repo]);
        polls += 1;
        var done = started ? Math.floor(polls / stepEvery) : 0;
        if (byHand && chat && !(hands['open-claude'] && polls - hands['open-claude'] >= AI_POLLS)) done = Math.min(done, STEP_IDS.length - 1);
        var ids = chat ? STEP_IDS.slice(0, 3).concat('ai') : STEP_IDS;
        var steps = ids.map(function (id, i) { var st = i < done ? 'done' : i === done ? 'running' : 'pending'; return { id: id, state: id === 'secret' || (id === 'ai' && st !== 'done') ? 'pending' : st }; }); // `secret` (older projects): only the person fills it, on GitHub
        return Promise.resolve({ steps: steps, pulpitUrl: done >= STEP_IDS.length - 1 ? 'https://example.github.io/' + repo + '/teamwain/' : '' }); // like the real backend: the address is known once the software is set up
      },
    };
    return api;
  }

  return { createApi: createApi, storageOf: storageOf, createDemoApi: createDemoApi, STEP_IDS: STEP_IDS, SESSION_KEY: SESSION_KEY };
});

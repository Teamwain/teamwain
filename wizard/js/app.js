// wizard/js/app.js — glue of the wizard (T28c, #467): state in a variable, one repaint function, events by delegation. The backend is only touched through WizardApi (`?demo=1` = the fake one).
// T50b: the Claude path holds no secret any more: the last step is a link that opens a new Claude chat with the message written (`?q=`), the glue only starts the installation (`finish-claude`).
(function () {
  'use strict';
  var M = window.WizardModel, L = window.WizardLangs;
  var R = window.WizardRender, A = window.WizardApi;
  var V = window.WizardAdvisor, NT = window.WizardNoToken, SV = window.WizardServer;
  var B = window.WizardBuild, IV = window.WizardInvite, PG = window.WizardPages;
  var DRAFT_KEY = 'teamwain.wizard.draft';
  var LANG_KEY = 'teamwain.lang';
  var MAX_POLLS = 400, SLOW_POLLS = 100, MISS_LIMIT = 5, misses = 0, TYPING_MS = 600; // T80f: from SLOW_POLLS checks (about 5 min) the wait for the AI gets a calm help

  var cfg = {}, api = null, add = null, timer = null, typing = null, asking = false, polls = 0, focusHeading = false; // asking = one question about the progress is out; `add` (T73f, #844): the screens "add a file" / "write a wish" (predat.js); null while handing over is off
  var advisor = V.createAdvisor();
  var dicts = {};
  var state = M.initialState('en');
  // T50f (#535): the time zone comes from the browser of the person (the task runs in THEIR hours); a browser without it = UTC
  try { state.tz = M.timezoneOf(Intl.DateTimeFormat().resolvedOptions().timeZone); } catch (e) { /* no Intl: UTC stays */ }
  var root = document.getElementById('app');

  function store(area, key, value) {
    try { var s = window[area]; if (value === undefined) return s.getItem(key); if (value === null) s.removeItem(key); else s.setItem(key, value); } catch (e) { /* storage may be blocked: nothing is remembered */ }
    return null;
  }
  function firstLang() {
    return L.pickLang(store('localStorage', LANG_KEY), navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language]);
  }
  /** The draft holds only harmless answers (never a code, a token or an advisor block). */
  function saveDraft() {
    store('sessionStorage', DRAFT_KEY, JSON.stringify({ screen: state.screen, projectName: state.project.name, waiting: state.project.waiting, build: B.toDraft(state.build), aiChoice: state.ai.choice, aiWindow: state.ai.window, hasFile: state.hasFile, ideaFor: state.ideaFor, returning: state.returning, pages: PG.toDraft(state) }));
  }
  function loadDraft() {
    try {
      var d = JSON.parse(store('sessionStorage', DRAFT_KEY) || 'null');
      if (!d) return;
      state.project.name = String(d.projectName || '');
      state.project.waiting = d.waiting === true; // the install card must survive the return from GitHub (the page is loaded again)
      if (d.build) state.build = B.fromDraft(d.build);
      if (M.AIS.indexOf(d.aiChoice) >= 0) state.ai.choice = d.aiChoice;
      if (M.windowOf(d.aiWindow)) state.ai.window = d.aiWindow;
      state.hasFile = d.hasFile === true; state.ideaFor = String(d.ideaFor || ''); state.returning = d.returning === true; PG.fromDraft(state, d.pages);
      state.screen = M.draftScreen(d.screen, state.handover) || state.screen;
    } catch (e) { /* a broken draft is ignored */ }
  }

  function loadDict(lang) {
    if (dicts[lang]) return Promise.resolve(dicts[lang]);
    return fetch('locales/' + lang + '/wizard.json', { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error('catalog'); return r.json(); }).then(function (d) { dicts[lang] = d; return d; });
  }

  function paint() {
    var active = document.activeElement;
    var focusId = active && active.id && root.contains(active) ? active.id : '';
    var caret = focusId && typeof active.selectionStart === 'number' ? [active.selectionStart, active.selectionEnd] : null;
    var dict = dicts[state.lang] || dicts.en || {};
    document.documentElement.lang = state.lang;
    document.title = dict.title || 'teamwain';
    [['#for-it', 'itOpen'], ['#build-help', 'helpOpen'], ['#build-kind', 'kindOpen']].forEach(function (d) { var el = root.querySelector(d[0]); if (el) state[d[1]] = el.open; }); // T78c: what the person opened stays open
    if (!add || !add.live()) root.innerHTML = R.render(state, dict, cfg); // a picked file or a written wish must survive a repaint
    if (add) add.attach();
    if (focusId) { var el = document.getElementById(focusId); if (el) { el.focus(); if (caret && el.setSelectionRange && el.type !== 'url') { try { el.setSelectionRange(caret[0], caret[1]); } catch (e) { /* not every type has a caret */ } } } }
    var h = root.querySelector('h2');
    if (h && focusHeading) { focusHeading = false; h.setAttribute('tabindex', '-1'); h.focus(); }
    Array.prototype.forEach.call(document.querySelectorAll('[data-lang-select]'), function (b) { b.value = state.lang; b.disabled = !!add && add.live(); });
    document.getElementById('skip').textContent = dict.skip || 'Skip';
  }
  function setLang(lang) {
    return loadDict(lang).then(function () { state.lang = lang; store('localStorage', LANG_KEY, lang); paint(); }, function () { state.problem = 'err.network'; paint(); });
  }

  function stopPolling() { if (typing) { clearTimeout(typing); typing = null; } if (timer) { clearInterval(timer); timer = null; } polls = 0; asking = false; }
  function startPolling(fn) {
    stopPolling();
    timer = setInterval(function () { polls += 1; if (polls > MAX_POLLS) { stopPolling(); if (fn === pollProgress) { state.checkHelp = 'stopped'; paint(); } return; } fn(); }, cfg.pollMs || 3000);
    fn();
  }
  function pollLookup() {
    if (M.repoProblem(state.project.name)) return;
    var name = state.project.name;
    api.lookup(name).then(function (r) {
      if (state.screen !== 'project' || state.project.name !== name) return;
      var p = state.project;
      p.lookup = r; p.failures = 0; p.reason = ''; p.expired = false;
      if (M.projectReady(r)) { p.waiting = false; stopPolling(); saveDraft(); }
      paint();
    }, function (err) {
      if (state.screen !== 'project' || state.project.name !== name) return;
      var p = state.project;
      // never swallowed (T43): an expired sign-in is shown at once, other failures after LOOKUP_FAIL_LIMIT in a row (then the polling stops until "Try again")
      if (err && err.status === 401) { p.expired = true; stopPolling(); paint(); return; }
      p.failures += 1; p.reason = M.checkReason(err);
      if (p.failures >= M.LOOKUP_FAIL_LIMIT) stopPolling();
      paint();
    });
  }
  /** Check at once (not at the next tick) when the person comes back from GitHub: the tab gets focus / becomes visible. */
  var lastKick = 0;
  function kickLookup() {
    var now = Date.now();
    var p = state.project; if (state.gate) return;
    if (state.screen === 'building' && !timer && !state.aiExpired && (state.checkHelp || (state.progress && state.progress.steps.some(function (s) { return s.id === 'ai' && s.state !== 'done'; })))) startPolling(pollProgress); // T80f: back from the Claude tab after the polling gave up
    if (now - lastKick < 1000 || state.screen !== 'project' || !state.login || !api || p.expired || M.repoProblem(p.name) || M.projectReady(p.lookup)) return;
    lastKick = now;
    startPolling(pollLookup);
  }
  function pollProgress() { // never a silent wait: MISS_LIMIT questions in a row without an answer (an error or nothing at all) are said on the page, and the asking goes on
    misses += 1; if (misses > MISS_LIMIT && state.checkHelp !== 'check') { state.checkHelp = 'check'; paint(); }
    if (asking) return; asking = true;
    api.progress(state.project.name).then(function (r) {
      asking = false; if (state.screen !== 'building') return;
      var before = JSON.stringify([state.progress, state.aiSlow, state.checkHelp]); state.progress = r; misses = 0; if (timer) state.checkHelp = ''; if (polls >= SLOW_POLLS) state.aiSlow = true;
      var seen = M.visibleSteps(r.steps);
      var all = seen.length && seen.every(function (s) { return s.state === 'done'; });
      if (r.steps.length && !api.demo && r.steps.every(function (s) { return s.state === 'done'; })) state.sessionOver = true; // T24c: this answer ended the sign-in on the server
      if (all || seen.some(function (s) { return s.state === 'failed'; })) stopPolling();
      if (JSON.stringify([state.progress, state.aiSlow, state.checkHelp]) !== before) paint(); // nothing new: the picture with the steps plays on and nothing jumps under the finger
    }, function (err) { asking = false; if (state.screen === 'building' && err && err.status === 401) { state.aiExpired = true; stopPolling(); paint(); } }); // an expired sign-in never comes back: stop; other failures are retried
  }

  function go(screen) {
    if (!M.canEnter(state, screen)) return;
    stopPolling(); if (add) add.leave();
    SV.dropRunnerToken(state); // T69b2b: the registration token is dropped when the step is left
    state.screen = screen; state.aiSlow = state.aiExpired = false; state.checkHelp = ''; misses = 0; state.errors = {}; state.problem = null; focusHeading = true;
    saveDraft(); paint();
    if (screen === 'project' && state.login && !M.repoProblem(state.project.name)) startPolling(pollLookup);
    if (screen === 'building' && !state.sessionOver) startPolling(pollProgress);
    if (M.ADD_SCREENS.indexOf(screen) >= 0) add.enter();
    window.scrollTo(0, 0);
  }
  function addTo(screen) { return function () { if (state.screen === 'project') state.returning = true; go(screen); }; }
  function step(delta) { var i = M.SCREENS.indexOf(state.screen) + delta; if (i >= 0 && i < M.SCREENS.length) go(M.SCREENS[i]); }

  function validate(screen) {
    var e = screen === 'build' ? M.buildProblem(state.build) : {};
    state.errors = e;
    return !Object.keys(e).length;
  }

  /** The empty or too long description on a small screen: its error is above the button, so the field is focused and brought to the top. */
  function showDescription() {
    var el = root.querySelector('#f-description');
    if (el) { el.focus({ preventScroll: true }); el.closest('.field').scrollIntoView({ block: 'start' }); }
  }

  /** The text of the problem line for a failed call: by the fixed code of the backend, never by a value. */
  function problemOf(err) {
    var c = err && err.code;
    if (err && err.status === 401) return 'err.expired';
    if (c === 'template-not-ready') return 'err.notReady';
    if (c === 'app-not-installed') return 'err.noApp';
    if (c === 'not-admin' || c === 'not-from-template' || c === 'repo') return 'err.repo';
    if (err && err.status === 429) return 'err.busy';
    return 'err.network';
  }

  /**
   * The click on "Finish with Claude" (the link itself opens the new tab): the installation issue is opened (a second press = `already-started`, fine) and the page moves on to the progress.
   * The idea rides in the field `advisor`: it is read ONCE MORE by the existing parser before it leaves the page (a block it refuses is never sent).
   */
  function finishClaude() {
    if (state.starting) return; if (state.ai.choice === 'claude' && !M.aiWindowOf(state)) return; // T50h: never without the hours
    var name = state.project.name;
    var answers = M.buildAnswers(state);
    state.starting = true; if (state.ai.choice === 'claude') { state.problem = null; paint(); } // seen at once; a link of another AI must first open its tab
    advisor.parse(answers.advisor || '').then(function (v) {
      if (!v.ok) { state.problem = 'err.idea'; paint(); return null; }
      return api.createProject(name, answers).then(function (r) { state.issueUrl = r && r.url; PG.started(state); go('building'); }, function (err) {
        if (!(err && err.code === 'already-started')) throw err;
        // T83a: the running installation may belong to another AI (the step `secret` instead of `ai`): then nothing was switched and nothing is "done"
        return api.progress(name).then(function (p) {
          var ids = ((p && p.steps) || []).filter(function (s) { return s.id !== 'issue' || s.state === 'done'; }).map(function (s) { return s.id; });
          if (answers.aiMode === 'chat-task' && ids.indexOf('issue') >= 0 && ids.indexOf('secret') >= 0) { state.problem = 'err.otherAi'; paint(); } else { state.progress = p; go('building'); } // a finished project: this answer ended the sign-in, the next poll gets 401
        }, function () { go('building'); }); // it runs already: the progress screen asks again by itself, `ai.finish.failed` would lie
      });
    }).catch(function (err) { state.problem = problemOf(err); }).then(function () { state.starting = false; if (state.screen !== 'building') paint(); });
  }

  /** T83a: the way out of `err.otherAi`: back to the first step with an empty name; what the person wrote about the idea stays. */
  function newProject() {
    Object.assign(state.project, M.freshCheck(), { name: '', lookup: null, waiting: false }); state.issueUrl = undefined;
    go('project');
  }

  /** A pasted advisor block in the text field: read by the parser; a late answer for a text that changed meanwhile is dropped. */
  function useAdvisor(text) {
    advisor.parse(text).then(function (r) {
      if (state.build.description !== text) return;
      B.applyAdvisor(state, r); saveDraft(); paint();
    });
  }
  function dictText(key) { return (dicts[state.lang] || dicts.en || {})[key] || ''; }
  function useExample(el) {
    if (B.applyExample(state, el && el.getAttribute('data-example'), dictText)) { saveDraft(); paint(); }
  }
  function copyAdvisor() { copyText('advisor-message', dictText('build.advisor.message'), 'briefNote', 'build.advisor.copied', 'build.advisor.copyFail'); }
  function typeDescription(v) {
    B.setDescription(state, v);
    var count = root.querySelector('#description-count');
    if (count) { var n = B.countOf(v); count.hidden = n < B.COUNT_FROM; count.textContent = dictText('build.count').replace('{n}', n).replace('{max}', M.LIMITS.text); }
    if (M.isAdvisorBlock(v)) useAdvisor(v);
  }

  /** The text goes to the clipboard only (never to the network or the draft); when that fails, the readonly textarea `id` is selected so the person copies it by hand. */
  function copyText(id, text, note, ok, failed) {
    var fail = function () { state[note] = failed; paint(); setTimeout(function () { var b = document.getElementById(id); if (b) { b.focus(); b.select(); } }, 0); };
    try { navigator.clipboard.writeText(text).then(function () { state[note] = ok; paint(); }, fail); } catch (e) { fail(); }
  }
  /** T71d (#649) task text, T69b1 (#670) server command, T69b2b runner token: the text of a readonly field on the screen. */
  function copyBox(id, note, ok, failed) { var box = document.getElementById(id); if (box) copyText(id, box.value, note, ok, failed); }

  /** T69b2b: registration token of the runner; held in `state` (memory) only, shown in a readonly field, copied to the clipboard only; never in the URL, a storage, the draft or the console. */
  function getRunnerToken() {
    var repo = state.login && state.project.name && !M.repoProblem(state.project.name) ? state.login + '/' + state.project.name : '';
    SV.requestRunnerToken(state, api, repo, paint); // a late answer of a step that was left is dropped there
  }
  /** T71f: the tab is opened synchronously in the click (popup blockers), then pointed at the one-use link of the Worker (checked against the config origin) or closed. */
  function authorizeCopilot() {
    if (state.copilotBusy) return; // double click: one tab only
    state.copilotBusy = true;
    var tab = null;
    try { tab = window.open('about:blank', '_blank'); if (tab) tab.opener = null; } catch (e) { tab = null; }
    var repo = state.login && state.project.name ? state.login + '/' + state.project.name : '';
    NT.authorizeCopilot({ api: api, repo: repo, backendUrl: cfg && cfg.backendUrl, tab: tab }).then(function (note) {
      state.copilotBusy = false; state.notokenNote = note; paint();
      if (!note) { copilotWatch = NT.createCopilotWatch({ api: api, repo: repo }); copilotWatch.start(); } // the tab opened: look at the status when the person comes back
    });
    paint(); // the button is disabled while the request runs
  }

  /** T71g: on every return to this page (focus / visible) ask the Worker whether the permission arrived (throttled and time-boxed by the watch); a network error changes nothing. */
  var copilotWatch = null;
  function checkCopilot() {
    if (!copilotWatch) return;
    copilotWatch.check().then(function (note) {
      if (!note) return;
      if (note === 'notoken.copilot.allowed') state.copilotAllowed = true;
      state.notokenNote = note; paint();
    });
  }

  /** T85h (#1101): back from the settings of GitHub: is the address of the app switched on? */
  function checkPages() { if (api && !api.demo && document.visibilityState !== 'hidden') PG.check(state, function (url, o) { return fetch(url, o); }).then(function (on) { if (on) { saveDraft(); paint(); } }); }

  var ACTIONS = {
    'open-pages': function () { PG.asked(state); saveDraft(); }, 'pages-done': function () { PG.confirm(state); saveDraft(); paint(); },
    'copilot-authorize': authorizeCopilot, 'retry-gate': function () { window.location.reload(); }, // the code waits in this tab
    'copy-notoken-text': function () { copyBox('notoken-text', 'notokenNote', 'notoken.copied', 'notoken.copyFail'); },
    'copy-server-command': function () { copyBox('server-command', 'serverNote', 'server.copied', 'server.copyFail'); },
    'get-runner-token': getRunnerToken,
    'copy-runner-token': function () { copyBox('runner-token', 'runnerNote', 'server.token.copied', 'server.token.copyFail'); },
    next: function () { if (state.screen === 'intro' || validate(state.screen)) { if (state.screen === 'build') state.ideaFor = state.project.name; step(1); } else { paint(); if (state.screen === 'build' && state.errors.description) showDescription(); } },
    back: function () { if (M.ADD_SCREENS.indexOf(state.screen) >= 0) go(state.progress ? 'building' : 'project'); else step(-1); },
    'add-file': addTo('file'), 'add-wish': addTo('wish'), 'add-retry': function () { add.enter(); },
    // the repaint waits one tick: the click on the link must finish (the new tab opens) before the markup under it is replaced
    'open-create': function () { state.project.waiting = true; saveDraft(); startPolling(pollLookup); setTimeout(paint, 0); },
    'retry-lookup': function () { Object.assign(state.project, M.freshCheck()); startPolling(pollLookup); paint(); },
    'retry-progress': function () { misses = 0; state.checkHelp = ''; startPolling(pollProgress); paint(); }, 'open-install': function () { startPolling(pollLookup); },
    'use-example': useExample, // T55 (#553): one click fills the description and the first success; the person edits them freely
    'copy-advisor': copyAdvisor,
    'finish-claude': finishClaude,
    'new-project': newProject,
    'finish-provider': finishClaude, // T59a (#589): ChatGPT / Copilot = the same start of the installation; the link itself opens the GitHub page
    'retry-finish': finishClaude, // T50e: the same start of the installation again (the link already opened the Claude tab)
  };
  root.addEventListener('click', function (ev) {
    var el = ev.target.closest ? ev.target.closest('[data-action]') : null;
    if (el && ACTIONS[el.getAttribute('data-action')]) ACTIONS[el.getAttribute('data-action')](el);
  });

  var FIELDS = {
    lang: function (v) { if (M.LANGS.indexOf(v) >= 0) setLang(v); },
    repoName: function (v) { state.project.name = v.trim(); state.project.lookup = null; state.project.waiting = false; Object.assign(state.project, M.freshCheck()); stopPolling(); if (add && state.login && !M.repoProblem(v)) typing = setTimeout(startPolling, TYPING_MS, pollLookup); state.errors = v.trim() && M.repoProblem(v) ? { repoName: 'shape' } : {}; return true; },
    hasFile: function (v, el) { state.hasFile = el.checked === true; return true; },
    kind: function (v) { if (M.KINDS.indexOf(v) >= 0) { B.setAnswer(state, 'kind', v); return true; } },
    description: typeDescription,
    audience: function (v) { B.setAnswer(state, 'audience', v); return true; },
    devices: function (v) { B.setAnswer(state, 'devices', v); return true; },
    data: function (v) { B.setAnswer(state, 'data', v); return true; },
    aiChoice: function (v) { if (M.AIS.indexOf(v) >= 0) { state.ai.choice = v; state.notokenNote = ''; return true; } },
    hasServer: function (v) { if (v === 'yes' || v === 'no') { state.hasServer = v; state.serverNote = ''; SV.dropRunnerToken(state); return true; } }, // T69b1: in memory only, not in the draft
    budgetVis: function (v) { if (v === 'public' || v === 'private') { state.budgetVis = v; return true; } }, // T69i: in memory only, not in the draft
    budgetPlan: function (v) { if (v === '' || v === 'free' || v === 'pro' || v === 'team') { state.budgetPlan = v || undefined; return true; } },
    aiWindow: function (v) { return M.setWindow(state, 'named', v); }, windowFrom: function (v) { return M.setWindow(state, 'from', v); }, windowTo: function (v) { return M.setWindow(state, 'to', v); }, windowAlways: function (v, el) { return M.setWindow(state, 'always', el.checked); },
  };
  function onField(ev) {
    var el = ev.target;
    var name = el.getAttribute && el.getAttribute('data-field');
    if (!name || !FIELDS[name]) return;
    var repaint = FIELDS[name](String(el.value), el);
    saveDraft();
    if (repaint && (name === 'repoName' || ev.type === 'change')) paint();
  }
  root.addEventListener('input', function (ev) { if (ev.target.type !== 'radio') onField(ev); });
  root.addEventListener('change', onField);
  window.addEventListener('focus', checkPages); document.addEventListener('visibilitychange', checkPages);
  window.addEventListener('focus', function () { kickLookup(); checkCopilot(); });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') { kickLookup(); checkCopilot(); } });
  Array.prototype.forEach.call(document.querySelectorAll('[data-lang-select]'), function (b) { b.innerHTML = L.options(state.lang); b.addEventListener('change', function () { FIELDS.lang(b.value); }); });

  /** The OAuth return: `#code=…` (or `#signin=denied|failed` = no sign-in, only a sentence) -> the fragment is removed at once, then the code is exchanged for a session token (kept in memory / sessionStorage by WizardApi). */
  function takeCode() {
    var m = /^#(?:code=([A-Za-z0-9._~-]{1,200})|signin=(denied|failed))$/.exec(String(window.location.hash || ''));
    if (!m) return null;
    if (m[2]) { state.problem = m[2] === 'denied' ? 'err.denied' : 'err.signin'; if (state.screen === 'intro') state.screen = 'project'; } // the person said no on GitHub, or GitHub sent no code
    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    return m[1] || null;
  }

  /** T71g: `#copilot=<value>` (only the values of the Worker) -> the fragment is removed at once; the tab then shows the stand-alone confirmation. Anything else is ignored. */
  function takeCopilotReturn() {
    var v = NT.copilotResult(window.location.hash);
    if (v) window.history.replaceState(null, '', window.location.pathname + window.location.search);
    return v;
  }

  /** T92p: the screen instead of the wizard; without `me` = the server took the invitation back in the middle of the work. */
  function shut(me) { if (state.gate) return; stopPolling(); if (add) add.leave(); state.gate = me ? me.gate : 'only'; state.gateLogin = me ? me.login : state.login; state.login = null; paint(); }
  function start() {
    var demo = /(^|[?&])demo=1(&|$)/.test(window.location.search);
    fetch('config.json', { cache: 'no-cache' }).then(function (r) { return r.json(); }).then(function (c) {
      cfg = c;
      api = demo ? A.createDemoApi({ base: c.backendUrl, lookupAfter: 2, scenario: (/[?&]scenario=([a-z]+)/.exec(window.location.search) || [])[1] }) : A.createApi({ base: c.backendUrl, storage: window.sessionStorage, onNotInvited: shut });
      cfg.loginUrl = api.loginUrl();
      if (demo) cfg.pollMs = 600;
      state.handover = c.handover === true && !!window.WizardHandOver; state.hours = c.hours === true;
      if (state.handover) add = window.WizardHandOver.createScreens({ state: state, config: cfg, api: api, frame: window.WizardFileFrame, paint: paint, tr: function (k, vars) { return R.makeTr(dicts[state.lang] || dicts.en)(k, vars); }, issueTr: function (k, vars) { return R.makeTr(dicts[L.projectLang(state.lang)] || dicts.en)(k, vars); }, box: function () { return document.getElementById('add-box'); }, hours: function () { return state.returning ? null : M.aiWindowOf(state); }, ideaHere: function () { return M.ideaHere(state); }, langNote: function () { return M.noteHere(state); }, ready: function () { return M.aiReady(state); } });
      var lang = firstLang();
      loadDraft(); if (IV.begin(state, window, B.setDescription)) saveDraft();
      return loadDict('en').then(function () { return lang === 'en' ? null : loadDict(lang); }).then(function () { state.lang = lang; });
    }).then(function () {
      state.copilotReturn = takeCopilotReturn();
      if (state.copilotReturn) return null; // no sign-in, no Worker call in this tab
      var code = takeCode();
      var ready = code ? api.exchangeCode(code).catch(function () { state.problem = 'err.signin'; }) : Promise.resolve();
      return ready.then(function () { return api.hasSession() ? IV.admit(api, window) : null; });
    }).then(function (me) {
      if (me && me.gate) return shut(me);
      state.login = me ? me.login : null; state.guided = !!me && me.guided;
      if (!state.login && M.SCREENS.indexOf(state.screen) > 1) state.screen = 'project';
      if (state.login && !M.canEnter(state, state.screen)) state.screen = 'project';
      paint();
      if (state.screen === 'project' && state.login && !M.repoProblem(state.project.name)) startPolling(pollLookup);
      if (M.ADD_SCREENS.indexOf(state.screen) >= 0) add.enter();
    }).catch(function () { state.problem = 'err.network'; paint(); });
  }
  start();
}());

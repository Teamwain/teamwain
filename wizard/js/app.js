// wizard/js/app.js — glue of the wizard (T28c, #467): state in a variable, one repaint function, events by delegation. The backend is only touched through WizardApi (`?demo=1` = the fake one).
// T50b: the Claude path holds no secret any more: the last step is a link that opens a new Claude chat with the message written (`?q=`). T100b (#1118): the installation starts by itself once our app is in the project.
(function () {
  'use strict';
  var M = window.WizardModel, L = window.WizardLangs;
  var R = window.WizardRender, A = window.WizardApi, V = window.WizardAdvisor, NT = window.WizardNoToken, SV = window.WizardServer;
  var OF = window.WizardOffice, PL = window.WizardPlan, PD = window.WizardPlanDesk, B = window.WizardBuild, ID = window.WizardIdeas, IV = window.WizardInvite, PG = window.WizardPages, SK = window.WizardSky, D = window.WizardDraft, PR = window.WizardProject, OW = window.WizardOwner, MK = window.WizardMake, NA = window.WizardNewApp, DF = window.WizardDefaults, links = null, side = null;
  var LANG_KEY = 'teamwain.lang', OPEN_KEY = 'teamwain.wizard.open', MAX_POLLS = 400, SLOW_POLLS = 100, ASK_POLLS = 20, MISS_LIMIT = 5, misses = 0, langAsked = '', TYPING_MS = 600; // T80f: from SLOW_POLLS checks (about 5 min) the wait for the installation gets a calm help; CH5: the wait for Claude from ASK_POLLS (about a minute)

  var cfg = {}, api = null, add = null, first = null, plan = null, office = null, timer = null, typing = null, asking = false, polls = 0, running = null, focusHeading = false, adrift = false, painting = false, held = false, missing = false; // `first` = the file in the first step (first-file.js; null while handing over is off); missing = the project was not found once; asking = one question about the progress is out; `add` (T73f, #844): the screens "add a file" / "write a wish" (predat.js); null while handing over is off; held = the start waits until this tab is seen
  var advisor = V.createAdvisor();
  var dicts = {};
  var state = M.initialState('en');
  // T50f (#535): the time zone comes from the browser of the person (the task runs in THEIR hours); a browser without it = UTC
  try { state.tz = M.timezoneOf(Intl.DateTimeFormat().resolvedOptions().timeZone); } catch (e) { /* no Intl: UTC stays */ }
  var root = document.getElementById('app');

  function firstLang() { return L.pickLang(D.store(window, 'localStorage', LANG_KEY), navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language]); }
  function saveDraft() { D.save(window, state, Date.now(), !!(api && api.demo)); if (first) first.tell(); }

  function loadDict(lang) {
    if (dicts[lang]) return Promise.resolve(dicts[lang]);
    return fetch('locales/' + lang + '/wizard.json', { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error('catalog'); return r.json(); }).then(function (d) { dicts[lang] = d; return d; });
  }

  function paint() {
    var active = document.activeElement, was = (root.querySelector('h2') || {}).textContent; adrift = root.contains(active) || (adrift && active === document.body); // T248: a repaint took the pressed button away: the next new heading gets the focus, so a screen reader says what happened
    var focusId = active && active.id && root.contains(active) ? active.id : '';
    var caret = focusId && typeof active.selectionStart === 'number' ? [active.selectionStart, active.selectionEnd] : null;
    var dict = dicts[state.lang] || dicts.en || {};
    document.documentElement.lang = state.lang;
    document.title = PR.tabTitle(state, dict);
    [['#for-it', 'itOpen'], ['#build-help', 'helpOpen'], ['#file-look', 'fileLook'], ['#project-more', 'moreOpen'], ['#project-name', 'nameOpen'], ['#app-open', 'howOpen'], ['#pages-how', 'pagesHow'], ['#where-phone-how', 'phoneOpen']].forEach(function (d) { var el = root.querySelector(d[0]); if (el) state[d[1]] = el.open; }); painting = true; // T78c: what the person opened stays open
    if (first) first.ready(); // a picked file or a written wish must survive a repaint
    if ((!add || !add.live()) && !(first && first.around(root, R.render(state, dict, cfg)))) root.innerHTML = R.render(state, dict, cfg);
    painting = false; if (add) add.attach(); if (first) first.attach();
    SK.paint(document, state, R.makeTr(dict), R.esc); if (cfg.askForHelp === true && window.WizardHelp) window.WizardHelp.paint(document, state, cfg, R.makeTr(dict), R); // T136
    if (focusId) { var el = document.getElementById(focusId); if (el) { el.focus(); if (caret && el.setSelectionRange && el.type !== 'url') { try { el.setSelectionRange(caret[0], caret[1]); } catch (e) { /* not every type has a caret */ } } } }
    var h = root.querySelector('h2');
    if (h && (focusHeading || (adrift && document.activeElement === document.body && h.textContent !== was))) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: !focusHeading }); focusHeading = adrift = false; }
    state.langLocked = !!add && add.live() || !!first && first.picking(); Array.prototype.forEach.call(document.querySelectorAll('[data-lang-select]'), function (b) { b.value = state.lang; b.disabled = state.langLocked; });
    var said = document.getElementById('said'), words = dict[state.said] || ''; if (said.textContent !== words) said.textContent = words;
    document.getElementById('skip').textContent = dict.skip || 'Skip'; document.getElementById('legal').innerHTML = R.legal(state, R.makeTr(dict), cfg); links.paint(); side.paint();
  }
  function setLang(lang) { langAsked = lang; return loadDict(lang).then(function () { if (langAsked !== lang) return; /* another one was picked while this one was on its way */ state.lang = lang; D.store(window, 'localStorage', LANG_KEY, lang); paint(); }, function () { if (langAsked === lang) { state.problem = 'err.network'; paint(); } }); }

  function stopPolling() { if (links) links.hold(null); if (typing) { clearTimeout(typing); typing = null; } if (timer) { clearInterval(timer); timer = null; } polls = 0; asking = false; }
  function startPolling(fn) {
    stopPolling(); if (links && links.hold(fn)) return; running = fn; // T283: over the page "Connections" no step goes on
    timer = setInterval(function () { polls += 1; if (polls > MAX_POLLS) { stopPolling(); if (fn === pollProgress) { state.checkHelp = 'stopped'; paint(); } return; } fn(); }, cfg.pollMs || 3000);
    fn();
  }
  function pollLookup() {
    if (M.repoProblem(state.project.name) || OW.idle(state) || PR.picks(state)) return;
    var name = state.project.name, ref = M.refOf(state, name), moved = function () { return links.on() || state.screen !== 'project' || M.refOf(state, state.project.name) !== ref; };
    api.lookup(ref).then(function (r) {
      if (moved()) return;
      var p = state.project;
      var before = JSON.stringify(p) + MK.view(state); p.lookup = r; Object.assign(p, M.freshCheck());
      // the person has answered both questions of GitHub (or the installation runs already): on by itself. A name that was only typed never starts anything, it gets a button.
      if (r.exists && !PR.isTaken(r)) p.made = name; if (MK.due(state)) return make(); if (p.born === name && !M.projectReady(r)) state.unseen += 1;
      if (M.projectReady(r)) { var on = p.waiting || M.isStarted(state); p.waiting = false; stopPolling(); saveDraft(); if (on && onward()) return; }
      if (JSON.stringify(p) + MK.view(state) !== before) paint(); // nothing new: no button moves under the finger
    }, function (err) {
      if (moved()) return;
      var p = state.project;
      if (OW.refused(state, err)) { stopPolling(); paint(); return; } // T101c: a clear no is not asked again and again
      // never swallowed (T43): an expired sign-in is shown at once, other failures after LOOKUP_FAIL_LIMIT in a row (then the polling stops until "Try again")
      if (err && err.status === 401) { MK.forget(state); p.expired = true; saveDraft(); stopPolling(); paint(); return; }
      p.failures += 1; p.reason = M.checkReason(err);
      if (p.failures >= M.LOOKUP_FAIL_LIMIT) stopPolling();
      paint();
    });
  }
  function make() { stopPolling(); MK.make(state, { api: api, ms: cfg.pollMs, save: saveDraft, paint: paint, unstart: D.unstart, look: function () { if (state.screen === 'project') startPolling(pollLookup); } }); } // T125
  /** The step after the project: Claude, or the place where another AI is connected. false = it cannot be entered yet. */
  function onward() { var next = state.ai.choice === 'claude' || M.isStarted(state) ? 'building' : M.OTHER_AI; if (!M.canEnter(state, next)) return false; go(next); return true; }
  /** The second step: a free name made of the idea (never over a name the person typed, never once GitHub was asked or the project exists), then the checks of the project. */
  function openProject() {
    var p = state.project, idea = state.build.description;
    if (!state.login || OW.idle(state)) return; if (PR.picks(state)) return void picker.load(); // T261
    if ((p.waiting && p.name) || M.isStarted(state) || state.returning || (p.name && (p.made === p.name || p.name !== p.suggested || PR.isFrom(p.name, idea)))) { if (!M.repoProblem(p.name)) startPolling(pollLookup); return; }
    var first = p.name = p.suggested = PR.nameFrom(idea); p.lookup = null; p.checking = true; paint();
    var who = M.ownerOf(state), use = function (name) { if (M.ownerOf(state) !== who) return; // the answer is about another account
      p.checking = false; if (state.screen !== 'project' || p.name !== first) return;
      p.name = p.suggested = name; saveDraft(); startPolling(pollLookup); paint();
    };
    PR.freeName(idea, function (name) { return api.lookup(M.refOf(state, name)); }).then(use, function () { use(first); }); // a failed check is said by the polling
  }
  /** 0.14.0: the tabs. An app of the list opens through the page anew (`toList`), so nothing of the step under it can stay; a new one asks first when something would be lost. */
  function openApp(ref) { stopPolling(); plan.stop(); unbound(function () { D.toList(window, api.demo); D.store(window, 'sessionStorage', OPEN_KEY, ref); window.location.reload(); }); }
  function newApp() { if (state.visit || D.isFinished(state)) ACTIONS['new-app'](); else if (!M.isStarted(state)) { PR.leave(state); state.screen = 'build'; side.signedIn(); saveDraft(); go('build'); } else if (window.WizardFirstFile.pending(state)) { state.problem = 'building.file.sending'; paint(); } else startOver(true); }
  function beside() { side = window.WizardSide.create({ state: state, win: window, doc: document, api: function () { return api; }, cfg: function () { return cfg; }, dict: function () { return dicts[state.lang] || dicts.en || {}; }, links: function () { return links; }, paint: paint, save: saveDraft, openApp: openApp, newApp: newApp, placed: function () { if (state.screen === 'project') { stopPolling(); typing = setTimeout(openProject, TYPING_MS); } }, click: onClick, field: onField }); Object.assign(FIELDS, side.fields); }
  /** T101a (#1138): for myself / for a company. On the second step the checks of the project start, or end, with it. */
  function switchOwner() { var wanted = state.oneStep && MK.asked(state) && !state.returning; MK.forget(state); OW.toggle(state, D.unstart); if (wanted && state.solo) MK.ask(state); /* "Create" was pressed already, this was the only question */ state.switchedAt = Date.now(); state.said = OW.said(state); saveDraft(); if (state.screen === 'project') stopPolling(); paint(); if (state.screen === 'project' && !state.project.checking) openProject(); }
  /** Check at once (not at the next tick) when the person comes back from GitHub: the tab gets focus / becomes visible. */
  var lastKick = 0;
  function kickLookup() {
    var now = Date.now(), p = state.project; if (links.on()) return links.back(); if (state.gate) return;
    if (held && document.visibilityState !== 'hidden') { held = false; if (state.screen === 'building') openBuilding(); }
    if (state.screen === 'building' && !timer && !state.aiExpired && (state.checkHelp || (state.progress && state.progress.steps.some(function (s) { return s.id === 'ai' && s.state !== 'done'; })))) startPolling(pollProgress); // T80f: back from the Claude tab after the polling gave up
    if (state.screen === 'project' && PR.picks(state)) { if (now - lastKick >= 1000 && state.login && api && !p.expired && state.mine && state.mine.projects && !state.mine.opening) { lastKick = now; picker.load(true); } return; }
    if (now - lastKick < 1000 || state.screen !== 'project' || !state.login || !api || p.expired || M.repoProblem(p.name) || M.projectReady(p.lookup) || p.checking || p.making) return;
    lastKick = now; startPolling(pollLookup);
  }
  /** Every question about the progress goes through here: the answer about a finished project ends the sign-in, so an approved text of a file goes first. `held` = it is still here, the page says why. */
  function askProgress(name) { return (first ? first.first() : Promise.resolve(true)).then(function (on) { return on ? api.progress(M.refOf(state, name)) : { held: true, steps: [] }; }); }
  function took(r) { state.progress = r; if (r && r.steps.length && !api.demo && !r.stays && !(r.expiresIn > 0) && r.steps.every(function (s) { return s.state === 'done'; })) state.sessionOver = true; } // T24c: this answer ended the sign-in on the server; T157: with `expiresIn` it waits for the plan
  function pollProgress() { // never a silent wait: MISS_LIMIT questions in a row without an answer (an error or nothing at all) are said on the page, and the asking goes on
    if (first && first.busy()) { misses = 0; return; } // the approved text is on its way
    misses += 1; if (misses > MISS_LIMIT && state.checkHelp !== 'check') { state.checkHelp = 'check'; paint(); }
    if (asking) return; asking = true;
    askProgress(state.project.name).then(function (r) {
      asking = missing = false; if (state.screen !== 'building') return;
      if (r.held) { if (first.stuck()) stopPolling(); return; } // the page says what happened to the text and offers the way on
      var before = JSON.stringify([state.progress, state.aiSlow, state.checkHelp]); took(r); misses = 0; if (timer) state.checkHelp = ''; if (polls >= (state.claudeOpened === state.project.name && r.steps.some(function (s) { return s.id === 'install' && s.state === 'done'; }) ? ASK_POLLS : SLOW_POLLS)) state.aiSlow = true;
      var seen = M.visibleSteps(r.steps);
      var all = seen.length && seen.every(function (s) { return s.state === 'done'; });
      finished();
      if (first && !all) first.after(seen).then(function () { if (first.stuck()) stopPolling(); }); // our server lends no early news about the installation
      if (all || seen.some(function (s) { return s.state === 'failed'; })) stopPolling();
      if (JSON.stringify([state.progress, state.aiSlow, state.checkHelp]) !== before) paint(); // nothing new: the picture with the steps plays on and nothing jumps under the finger
    }, function (err) { asking = false; if (state.screen === 'building' && err && err.status === 401) { state.aiExpired = true; stopPolling(); paint(); } else if (state.screen === 'building' && PR.isGone(err, M.companyOf(state))) { if (missing) gone(); else missing = true; } }); // an expired sign-in never comes back and a project that is not there neither, once it was said twice in a row (GitHub answers 404 for a moment too); other failures are retried
  }

  /** The approved text once more, or on without it. A finished project is not asked about any more. */
  function sendAgain() { if (D.isFinished(state)) first.deliver(); else if (M.isStarted(state)) startPolling(pollProgress); else startInstall(); }

  function toProject() { go(M.canEnter(state, 'project') ? 'project' : 'build'); } function leaveVisit() { D.endVisit(window); window.location.reload(); } function startOver(all) { stopPolling(); plan.stop(); unbound(function () { if (all) window.WizardFirstFile.drop(window, api.demo); D.leave(window, api.demo, all); window.location.reload(); }); } /* T157: a sign-in that only waits for the plan of one project is no use to another one: it ends first */ function unbound(then) { if (api.closing()) api.signOut().then(function () { D.signedIn(state, null); then(); }); else then(); } // T102d: from a visit to something of their own: what the person had begun in this browser comes back
  /** Deleted, renamed, or our app was taken out: back to the project step, which says so and leads on. The idea and the name stay. */
  function gone() { D.unstart(state); toProject(); state.problem = 'add.gone'; paint(); }

  /** The AI is proven connected: the last page, and the copy of the draft in the browser is deleted. true = it is over. */
  function finished() { if (!IV.connected(M.visibleSteps((state.progress && state.progress.steps) || []))) return false; if (!D.isFinished(state)) { state.project.finished = state.project.name; focusHeading = true; saveDraft(); links.up(); plan.look(); } return true; }

  function go(screen) {
    if (state.visit && screen !== 'building' && M.ADD_SCREENS.indexOf(screen) < 0) return leaveVisit(); if (!M.canEnter(state, screen)) return;
    stopPolling(); if (add) add.leave();
    if (state.screen === 'project') MK.forget(state); if (first) first.leave(); if (state.screen === 'build' && !M.aiWindowOf(state)) state.ai.window = 'always'; // hours that are not whole go no further
    SV.dropRunnerToken(state); // T69b2b: the registration token is dropped when the step is left
    state.screen = screen; state.aiSlow = state.aiExpired = false; state.checkHelp = ''; misses = 0; missing = false; state.errors = {}; state.problem = null; state.said = ''; focusHeading = true;
    saveDraft(); paint();
    if (screen === 'project') openProject();
    if (screen === 'building') openBuilding();
    if (M.ADD_SCREENS.indexOf(screen) >= 0) add.enter();
    links.up();
  }
  function addTo(screen) { return function () { if (state.screen === 'project') { state.returning = true; state.picking = false; } go(screen); }; }
  /** The last step: the installation starts by itself, once; a running one is only watched. */
  function openBuilding() {
    if (state.sessionOver) return; if (state.visit) return void plan.look();
    if (M.isStarted(state) && state.project.startedAi === state.ai.choice) startPolling(pollProgress); else startInstall();
  }
  function step(delta) { var i = M.SCREENS.indexOf(state.screen) + delta; if (i >= 0 && i < M.SCREENS.length) go(M.SCREENS[i]); }

  function validate(screen) { state.errors = screen === 'build' ? Object.assign(M.buildProblem(state.build), M.aiWindowOf(state) ? null : { window: 'empty' }) : {}; return !Object.keys(state.errors).length; }

  /** The empty or too long description on a small screen: its error is above the button, so the field is focused and brought to the top. */
  function showDescription() { var el = root.querySelector('#f-description'); if (el) { if (el.focus) el.focus({ preventScroll: true }); (el.closest('.field') || el).scrollIntoView({ block: 'start' }); } }

  /**
   * The installation issue is opened (a second call = `already-started`, fine) and its progress is watched. On the last step this happens by itself; for another AI at the click on its link (which opens the new tab).
   * The idea rides in the field `advisor`: it is read ONCE MORE by the existing parser before it leaves the page (a block it refuses is never sent).
   */
  function startInstall() {
    if (state.starting) return;
    if (document.visibilityState === 'hidden') { held = true; return; } // T100b: the person is in another tab, which may be starting it right now
    var name = state.project.name, ai = state.ai.choice, answers = M.buildAnswers(Object.assign({}, state, { build: Object.assign({}, state.build, { audience: DF.audienceOf(state) }) }));
    var started = function () { Object.assign(state.project, { started: name, startedAi: ai, startedBy: state.login, startedUid: state.uid, unstarted: '', startSent: '' }); state.ideaFor = name; saveDraft(); side.used(); if (state.screen === 'building') { if (!finished()) startPolling(pollProgress); } else if (state.screen === M.OTHER_AI && ai !== 'claude') go('building'); }; // a start with Claude in the background does not take the person away from the choice of another AI
    // T83a: the running installation may belong to another AI (the step `secret` instead of `ai`): then nothing was switched and nothing is "done"
    var watch = function (p) {
      if (p && p.held) return;
      var ids = ((p && p.steps) || []).filter(function (s) { return s.id !== 'issue' || s.state === 'done'; }).map(function (s) { return s.id; });
      if (ids.indexOf('issue') >= 0 && ids.indexOf(ai === 'claude' ? 'secret' : 'ai') >= 0) state.problem = 'err.otherAi'; else { took(p); started(); }
    };
    var send = function () {
      PG.started(state); // `sending` before the call: a reload in the middle of it must know
      return MK.whenReady(function () { D.sending(state, name, Date.now()); saveDraft(); return api.createProject(M.refOf(state, name), answers); }, cfg.pollMs || 3000).then(function (r) { state.issueUrl = r && r.url; started(); }, function (err) {
        D.refused(state, err); saveDraft();
        if (!(err && err.code === 'already-started')) throw err;
        return askProgress(name).then(watch, started); // it runs already: the progress asks again by itself, `ai.finish.failed` would lie
      });
    };
    state.starting = true; state.ideaFor = name; if (state.screen === 'building') { state.problem = null; paint(); } // seen at once; a link of another AI must first open its tab
    D.alone(window, navigator, function () { return advisor.parse(answers.advisor || '').then(function (v) {
      if (state.project.name !== name) return null; // changed while another tab was at work
      if (D.startedElsewhere(window, state, ai, Date.now())) return started();
      if (!v.ok) { state.problem = 'err.idea'; return null; }
      return D.sentBefore(state, askProgress, name).then(function (p) { return p ? watch(p) : send(); });
    }); }).catch(function (err) { state.problem = PR.problemOf(err, M.companyOf(state)); if (state.problem === 'err.expired') { state.project.waiting = true; saveDraft(); } /* after a new sign-in it goes on by itself */ }).then(function () { state.starting = false; if (state.project.name !== name && state.screen === 'building') openBuilding(); else paint(); });
  }

  /** T83a: the way out of `err.otherAi`: back to the project with a new name; what the person wrote about the idea stays. T100b: also out of a failed installation and of one nobody can find out about. */
  function newProject() {
    plan.stop();
    unbound(function () { D.unstart(state); Object.assign(state.project, { name: '', suggested: '' }); state.returning = false; toProject(); });
  }

  /** A pasted advisor block in the text field: read by the parser; a late answer for a text that changed meanwhile is dropped. */
  function useAdvisor(text) {
    advisor.parse(text).then(function (r) {
      if (state.build.description !== text) return;
      B.applyAdvisor(state, r); saveDraft(); paint();
    });
  }
  function dictText(key) { return (dicts[state.lang] || dicts.en || {})[key] || ''; }
  function useExample(el) { if (B.applyExample(state, el && el.getAttribute('data-example'), dictText)) { saveDraft(); paint(); } }
  function typeDescription(v) { B.typed(state, root, v, dictText); if (M.isAdvisorBlock(v)) useAdvisor(v); }

  /** The text goes to the clipboard only (never to the network or the draft); when that fails, the readonly textarea `id` is selected so the person copies it by hand. */
  function copyText(id, text, note, ok, failed) {
    var fail = function () { state[note] = failed; paint(); setTimeout(function () { var b = document.getElementById(id); if (b) { b.focus(); b.select(); } }, 0); };
    try { navigator.clipboard.writeText(text).then(function () { state[note] = ok; paint(); }, fail); } catch (e) { fail(); }
  }
  /** T71d (#649) task text, T69b1 (#670) server command, T69b2b runner token: the text of a readonly field on the screen. */
  function copyBox(id, note, ok, failed) { var box = document.getElementById(id); if (box) copyText(id, box.value, note, ok, failed); }

  /** T69b2b: registration token of the runner; held in `state` (memory) only, shown in a readonly field, copied to the clipboard only; never in the URL, a storage, the draft or the console. */
  function getRunnerToken() {
    var repo = state.login && state.project.name && !M.repoProblem(state.project.name) ? M.ownerOf(state) + '/' + state.project.name : '';
    SV.requestRunnerToken(state, api, repo, paint); // a late answer of a step that was left is dropped there
  }
  var copilot = NT.createGlue(state, function () { return { api: api, backendUrl: cfg && cfg.backendUrl, repo: M.ownerOf(state) + '/' + state.project.name }; }, function () { paint(); }), checkCopilot = copilot.check;

  /** T85h (#1101): back from the settings of GitHub: is the address of the app switched on? */
  function checkPages() { if (api && !api.demo && document.visibilityState !== 'hidden') PG.check(state, function (url, o) { return fetch(url, o); }).then(function (on) { if (on) { saveDraft(); paint(); } }); }

  var ACTIONS = {
    'open-pages': function () { PG.asked(state); saveDraft(); }, 'pages-done': function () { PG.confirm(state); saveDraft(); paint(); },
    'copilot-authorize': copilot.authorize, 'retry-gate': function () { window.location.reload(); }, 'other-account': function (el) { el.disabled = true; api.otherAccount().then(function (url) { el.disabled = false; window.location.assign(url); }); }, 'sign-out': function (el) { el.disabled = true; var out = api.signOut(); window.WizardLeave.signOut(window, api.demo); out.then(function () { window.location.reload(); }); }, 'no-account': function () { state.accountOpen = !state.accountOpen; paint(); }, // the code waits in this tab
    'copy-notoken-text': function () { copyBox('notoken-text', 'notokenNote', 'notoken.copied', 'notoken.copyFail'); },
    'copy-server-command': function () { copyBox('server-command', 'serverNote', 'server.copied', 'server.copyFail'); },
    'get-runner-token': getRunnerToken,
    'copy-runner-token': function () { copyBox('runner-token', 'runnerNote', 'server.token.copied', 'server.token.copyFail'); },
    next: function () { if (!M.aiWindowOf(state)) state.ai.window = 'always'; if (validate(state.screen)) { if (state.screen === 'build' && first && first.stops()) { paint(); return; } if (state.screen !== 'project') { if (state.returning && !M.isStarted(state)) { PR.leave(state); side.signedIn(); } state.returning = false; if (state.screen === 'build' && state.login && cfg.signInFirst) { var p = state.project; if (p.name === p.suggested && !M.isStarted(state) && p.made !== p.name) p.name = p.suggested = ''; MK.ask(state); } if (state.oneStep) state.switchedAt = Date.now(); /* the second half of a double click never answers the next page */ step(1); } else if (!onward()) go('build'); } else { paint(); if (state.screen === 'build') showDescription(); } },
    back: function () { if (M.ADD_SCREENS.indexOf(state.screen) >= 0) go(state.progress ? 'building' : 'project'); else if (state.screen === M.OTHER_AI) go(M.isStarted(state) ? 'building' : 'project'); else step(-1); },
    'first-remove': function () { first.remove(); }, 'first-retry': sendAgain, 'first-without': function () { first.without(); sendAgain(); }, // T100c: without it now, the last page asks for the file as before
    'add-file': addTo('file'), 'add-wish': addTo('wish'), 'add-retry': function () { add.enter(); },
    // the repaint waits one tick: the click on the link must finish (the new tab opens) before the markup under it is replaced
    'make-project': function () { MK.ask(state); saveDraft(); if (state.login && MK.due(state)) make(); else if (state.login) startPolling(pollLookup); }, 'open-create': function () { if (M.isStarted(state)) D.unstart(state); state.project.waiting = true; saveDraft(); startPolling(pollLookup); setTimeout(paint, 0); },
    login: function () { MK.forget(state); saveDraft(); }, 'make-again': function () { MK.again(state); saveDraft(); make(); }, 'make-by-hand': function () { MK.byHand(state); saveDraft(); startPolling(pollLookup); paint(); }, 'retry-lookup': function () { Object.assign(state.project, M.freshCheck()); startPolling(pollLookup); paint(); },
    'retry-progress': function () { misses = 0; state.checkHelp = ''; startPolling(pollProgress); paint(); },
    // T100b: the person goes to GitHub in this tab and the page is loaded again on the way back: `waiting` lets it go on by itself then
    'open-install': function () { state.project.waiting = true; saveDraft(); startPolling(pollLookup); },
    'allow-claude': function () { state.claudeAllowed = state.project.name; saveDraft(); setTimeout(paint, 0); }, 'open-claude': function () { state.claudeOpened = state.project.name; state.aiSlow = false; saveDraft(); if (!state.aiExpired) startPolling(pollProgress); setTimeout(paint, 0); },
    'came-back': function () { if (first && first.stops()) { paint(); return; } state.returning = state.picking = true; state.choosing = false; go('project'); }, 'other-project': function () { stopPolling(); plan.stop(); unbound(function () { D.toList(window, api.demo); window.location.reload(); }); }, // T261: the list of their projects; T73f: the name is enough too
    'switch-owner': switchOwner, 'other-ai': function () { go(M.OTHER_AI); }, 'use-claude': function () { go('building'); },
    'use-example': useExample, // T55 (#553): one click fills the description and the first success; the person edits them freely
    'copy-advisor': function () { copyText('advisor-message', ID.message(state, dictText), 'briefNote', 'build.advisor.copied', 'build.advisor.copyFail'); },
    'new-project': newProject, 'end-visit': leaveVisit, 'new-app': function () { NA.ask(state, D.begun(window, Date.now())) ? paint() : startOver(true); }, 'new-app-over': function () { startOver(true); }, 'new-app-back': function () { if (NA.back(state)) startOver(false); else paint(); }, // T149
    'finish-provider': startInstall, // T59a (#589): ChatGPT / Copilot = the same start of the installation; the link itself opens the GitHub page
    'retry-finish': startInstall,
  };
  function onClick(ev) {
    var el = ev.target.closest ? ev.target.closest('[data-action]') : null;
    var name = el && el.getAttribute('data-action');
    if (OW.again(state, name, ev.detail, Date.now())) { ev.preventDefault(); return; }
    if (name && api && api.byHand && api.byHand(name)) ev.preventDefault(); // the walk without a network never leaves the page
    if (name && ACTIONS[name]) ACTIONS[name](el); else if (name && side.actions[name]) side.actions[name](el); else if (plan && plan.actions[name]) plan.actions[name](el); else if (office && office.actions[name]) office.actions[name](el);
  }
  root.addEventListener('click', onClick);

  var FIELDS = {
    company: function (v) { OW.setCompany(state, v, D.unstart); stopPolling(); if (state.login && M.companyOf(state)) typing = setTimeout(openProject, TYPING_MS); return true; }, // T101c (#1141)
    lang: function (v) { if (M.LANGS.indexOf(v) >= 0 && !state.langLocked) setLang(v); },
    mine: function (v) { picker.search(v); }, repoName: function (v) { state.picking = false; if (!state.solo && M.isStarted(state)) state.returning = true; state.project.name = v.trim(); state.project.lookup = null; state.project.ask = 0; state.project.waiting = state.project.checking = false; Object.assign(state.project, M.freshCheck()); stopPolling(); if (add && state.login && !M.repoProblem(v)) typing = setTimeout(startPolling, TYPING_MS, pollLookup); state.errors = v.trim() && M.repoProblem(v) ? { repoName: 'shape' } : {}; return true; },
    kind: function (v) { if (M.KINDS.indexOf(v) >= 0) { B.setAnswer(state, 'kind', v); return true; } },
    description: typeDescription, web: function (v, el, done) { ID.type(state, v, root, cfg, dictText, done); }, // T110: in memory only, not in the draft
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
    var el = ev.target; if (painting) return; // T100a: a repaint takes the field away and the browser says `change` in the middle of it: a second repaint inside the first one would break both
    var name = el.getAttribute && el.getAttribute('data-field');
    if (!name || !FIELDS[name]) return;
    var repaint = FIELDS[name](String(el.value), el, ev.type === 'change');
    saveDraft(); if (side.box.contains(el)) side.keep(name);
    if (repaint && (name === 'repoName' || name === 'company' || name === 'placeCompany' || ev.type === 'change') || first && !ev.isComposing && first.moved()) paint(); // moved: another idea, the approved text of a file does not hold for it
  }
  var picker = PR.createPicker({ state: state, api: function () { return api; }, paint: paint, save: saveDraft, unstart: D.unstart, go: go, look: function () { startPolling(pollLookup); }, waits: function () { return window.WizardFirstFile.pending(state); }, visit: function (of, files) { D.keepFiles(window, files); window.location.hash = 'project=' + of; } }); Object.assign(ACTIONS, picker.actions); // T261 (#1589); draft.js loads the page again for the visit
  plan = PL.create({ state: state, words: function () { return R.makeTr(dicts[state.lang] || dicts.en); }, project: function () { var said = dicts[L.projectLang(state.lang)]; return R.makeTr(said || dicts.en); }, api: function () { return PD && PD.createDesk({ api: function () { return api; }, repo: function () { return M.ownerOf(state) + '/' + state.project.name; }, login: function () { return state.login; } }); }, ref: function () { return M.refOf(state, state.project.name); }, paint: paint, signedIn: function () { return state.handover && !!state.login && !state.sessionOver; }, signedOut: function () { state.sessionOver = true; state.hourOver = api.closing(); }, over: function () { if (!api.closing() || state.sessionOver || (first && !first.idle()) || state.office.open) return; state.sessionOver = true; api.signOut(); paint(); }, login: function () { saveDraft(); window.location.assign(cfg.loginUrl); }, visible: function () { return document.visibilityState !== 'hidden'; }, learn: function () { var name = state.project.name; return api.lookup(M.refOf(state, name)).then(function (l) { if (state.visit && state.project.name === name && l.exists) { state.project.lookup = l; paint(); } return l.exists === true; }, function () { return false; }); } }); plan.attach(root);
  office = OF.create({ state: state, desk: OF.createDesk({ api: function () { return api; }, repo: function () { return M.ownerOf(state) + '/' + state.project.name; }, login: function () { return state.login; }, words: function () { return OF.WORDS[L.projectLang(state.lang)]; }, alone: function (work) { return D.alone(window, navigator, work, 'office'); } }), store: function (v) { return D.store(window, 'sessionStorage', 'teamwain.wizard.office', v); }, ref: function () { return M.refOf(state, state.project.name); }, paint: paint, signedIn: function () { return state.handover && !!state.login && !state.sessionOver; }, signedOut: function () { state.sessionOver = true; }, login: function () { saveDraft(); window.location.assign(cfg.loginUrl); }, visible: function () { return document.visibilityState !== 'hidden'; }, ideaSent: function () { plan.look(); }, copy: function (text) { return navigator.clipboard.writeText(text); } }); office.attach(root); root.addEventListener('input', function (ev) { if (ev.target.type !== 'radio') onField(ev); }); // T102b
  root.addEventListener('change', onField); beside();
  window.addEventListener('focus', checkPages); document.addEventListener('visibilitychange', checkPages);
  window.addEventListener('focus', function () { kickLookup(); checkCopilot(); });
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') { kickLookup(); checkCopilot(); } });
  Array.prototype.forEach.call(document.querySelectorAll('[data-lang-select]'), function (b) { b.innerHTML = L.options(state.lang); b.addEventListener('change', function () { FIELDS.lang(b.value); }); });
  links = window.WizardConnections.create({ state: state, win: window, doc: document, api: function () { return api; }, html: function () { return R.links(state, dicts[state.lang] || dicts.en || {}, cfg); }, title: function () { return dictText('links.title'); }, save: function () { MK.forget(state); saveDraft(); }, paint: paint, pause: function () { var fn = timer && running; stopPolling(); return fn || null; }, resume: function (fn) { if (fn) startPolling(fn); else kickLookup(); } }); // T283
  /** The OAuth return: `#code=…` (or `#signin=denied|failed` = no sign-in, only a sentence) -> the fragment is removed at once, then the code is exchanged for a session token (kept in memory / sessionStorage by WizardApi). */
  function takeCode() {
    var m = /^#(?:code=([A-Za-z0-9._~-]{1,200})|signin=(denied|failed))$/.exec(String(window.location.hash || ''));
    if (!m) return null;
    if (m[2]) { MK.forget(state); saveDraft(); state.problem = m[2] === 'denied' ? 'err.denied' : 'err.signin'; if (!state.visit) state.screen = M.canEnter(state, 'project') ? 'project' : 'build'; } // the person said no on GitHub, or GitHub sent no code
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
      api = demo ? A.createDemoApi({ base: c.backendUrl, byHand: true, scenario: (/[?&]scenario=([a-z]+)/.exec(window.location.search) || [])[1] }) : A.createApi({ base: c.backendUrl, win: window, onNotInvited: shut });
      cfg.loginUrl = api.loginUrl(); cfg.startUrl = api.startUrl(); if (demo) cfg.pollMs = 600; else state.known = D.known(window);
      state.handover = c.handover === true && !!window.WizardHandOver; state.hours = c.hours === true; state.oneStep = c.signInFirst === true; state.companies = c.companies === true || demo && /[?&]scenario=company/.test(window.location.search); state.officeSetup = c.officeSetup === true && !demo; // T133
      var words = function (lang) { return function (k, vars) { return R.makeTr(dicts[lang()] || dicts.en)(k, vars); }; }, tr = words(function () { return state.lang; }), issueTr = words(function () { return L.projectLang(state.lang); });
      if (state.handover) add = window.WizardHandOver.createScreens({ state: state, config: cfg, api: api, repo: function () { return M.ownerOf(state) + '/' + state.project.name; }, ref: function () { return M.refOf(state, state.project.name); }, frame: window.WizardFileFrame, paint: paint, tr: tr, issueTr: issueTr, box: function () { return document.getElementById('add-box'); }, hours: function () { return state.returning || state.visit ? null : M.aiWindowOf(state); }, ideaHere: function () { return M.ideaHere(state); }, langNote: function () { return M.noteHere(state); }, later: function () { return !!M.ideaHere(state) && M.withFile(state) && !!M.sharedLater && M.sharedLater(state); }, ready: function () { return M.aiReady(state); }, onFile: function (sent) { if (first) first.replaced(sent); } });
      var lang = firstLang();
      state.since = Date.now(); D.apply(state, D.read(window, Date.now(), !!IV.read(window).idea, demo)); if (IV.begin(state, window, B.setDescription)) saveDraft(); side.begin();
      state.visitBack = state.visit && D.begun(window, Date.now()); if (state.handover && !state.visit) first = window.WizardFirstFile.create({ state: state, win: window, api: api, handOver: window.WizardHandOver, frame: window.WizardFileFrame, alone: function (work) { return D.alone(window, navigator, work, 'file'); }, save: saveDraft, paint: paint, topics: window.WizardFirstFile.loadTopics, tr: tr, issueTr: issueTr, box: function () { return document.getElementById('file-box'); } });
      if (demo) api.resume(state);
      return loadDict('en').then(function () { return lang === 'en' ? null : loadDict(lang); }).then(function () { state.lang = lang; });
    }).then(function () {
      state.copilotReturn = takeCopilotReturn();
      if (state.copilotReturn) return null; // no sign-in, no Worker call in this tab
      var code = takeCode();
      var ready = code ? api.exchangeCode(code).catch(function () { state.problem = 'err.signin'; }) : Promise.resolve();
      return ready.then(function () { return api.hasSession() ? IV.admit(api, window) : null; });
    }).then(function (me) {
      if (me && me.gate) return shut(me);
      if (me) state.sessionOver = false; // signed in again after the installation ended the last sign-in
      if (me || !D.isFinished(state)) D.signedIn(state, me); MK.bind(state); side.signedIn();
      if (me && first) first.signedIn(me.login);
      if (me && state.visit && !D.isMine(state)) { state.problem = 'err.linkOther'; state.visitOther = state.sessionOver = true; state.login = state.project.startedBy; } /* the page stays, nothing is asked with the sign-in of somebody else */ else if (me && !D.isMine(state)) { D.unstart(state); state.project.name = state.project.suggested = ''; } // somebody else is signed in: that project is not theirs
      if (!state.login && M.canEnter(Object.assign({}, state, { login: '-' }), state.screen) && [M.OTHER_AI, 'building'].indexOf(state.screen) >= 0) state.screen = 'project'; // the sign-in is asked for there, then the page goes on by itself
      if (state.login && !M.canEnter(state, state.screen)) state.screen = 'project';
      paint();
      var wanted = D.store(window, 'sessionStorage', OPEN_KEY); if (wanted && state.login) { D.store(window, 'sessionStorage', OPEN_KEY, null); if (PR.picks(state)) return picker.load(true).then(function () { return picker.open(wanted, true); }); }
      if (state.screen === 'project') openProject();
      if (state.screen === 'building') { if (!D.isFinished(state)) openBuilding(); else { if (first) first.deliver(); plan.look(!!me && !state.visitOther && 'auto'); office.resume(); } }
      if (M.ADD_SCREENS.indexOf(state.screen) >= 0) add.enter();
    }).catch(function () { state.problem = 'err.network'; state.offline = true; paint(); });
  }
  start();
}());

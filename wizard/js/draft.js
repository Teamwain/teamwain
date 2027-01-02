// wizard/js/draft.js — what survives a reload, the sign-in, a new account and both questions of GitHub (T100b, #1118). Harmless answers only: never a code, a token or a pasted advisor block.
// The tab keeps its own copy (sessionStorage). The browser keeps a second one (localStorage) for a person who comes back in a new tab; it is deleted once the project is finished, or when it is older than 7 days.
// A started installation holds only for the account that started it, so its name (never the sign-in) is kept with it. The walk `?demo=1` has a draft of its own and never touches the shared one.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./model.js'), require('./build.js'), require('./pages.js'), require('./langs.js'), require('./leave.js'), require('./claude-steps.js'));
  else {
    root.WizardDraft = factory(root.WizardModel, root.WizardBuild, root.WizardPages, root.WizardLangs, root.WizardLeave, root.WizardClaudeSteps);
    root.addEventListener('hashchange', function () { if (/^#project=/.test(root.location.hash)) root.location.reload(); }); // T102d: the link to a plan opened over the open wizard
  }
})(typeof self !== 'undefined' ? self : this, function (M, B, PG, L, LV, CS) {
  'use strict';

  var KEY = 'teamwain.wizard.draft';
  var KEEP_MS = 7 * 24 * 3600 * 1000;
  /** One start of the installation at a time in the whole browser. Without Web Locks a note in the shared storage does it: a tab that was closed in the middle blocks the others for LEASE_MS at most (longer than both answers of the server may take). */
  var LOCK = 'teamwain.wizard.start', LEASE_MS = 65000, SETTLE_MS = 60, AGAIN_MS = 250;
  /** How long our server may take to open the installation issue: it waits up to 9 s for a new project (READY_POLLS x READY_WAIT_MS of worker/src/projects.mjs), then asks GitHub a few times. */
  var START_MS = 20000, START_AGAIN_MS = 1000;

  /** T102d (#1222): this tab came through a link to the plan of one project: only whose it is and its name. A visit has nothing in common with what the person has begun: it neither reads nor writes the draft, and the file that waits in this tab stays where it is. */
  var VISIT = 'teamwain.wizard.visit', FILES = 'teamwain.wizard.files';

  /** When a project was last finished in this browser. A tab that is older must not bring its answers back into the shared storage (T100e, #1120): only a time, nothing of the person. */
  var OVER = 'teamwain.wizard.over';

  /** Reads (no `value`), writes, or deletes (`null`). A blocked storage only means that nothing is remembered. */
  function store(win, area, key, value) {
    try { var s = win[area]; if (value === undefined) return s.getItem(key); if (value === null) s.removeItem(key); else s.setItem(key, value); } catch (e) { /* blocked */ }
    return null;
  }

  function toDraft(state) {
    var p = state.project;
    return {
      since: state.since, screen: state.screen, solo: state.solo === true, company: state.company, placeBy: L.markOf(state.login) || state.placeBy || '', trial: !!state.trial && !!M.companyOf(state) && (M.isStarted(state) || !!p.startSent), projectName: p.name, suggested: p.suggested, made: p.made, born: p.born, ask: p.ask, askBy: p.ask ? p.askBy : '', byHand: p.byHand, waiting: p.waiting, started: p.started, startedAi: p.startedAi, startedBy: p.started ? p.startedBy : '', startedUid: p.started ? p.startedUid : 0, startSent: p.startSent, startSentAt: p.startSentAt, startWindow: p.startWindow, claudeOpened: state.claudeOpened, claudeAllowed: state.claudeAllowed, claudeIds: CS.idsOf(p.name, p.lookup, state.claudeIds),
      build: B.toDraft(state.build), aiChoice: state.ai.choice, aiWindow: state.ai.window, hasFile: state.hasFile, fileSent: state.fileSent, ideaFor: state.ideaFor, returning: state.returning, picking: state.picking === true, choosing: state.choosing === true, cameBack: state.cameBack, pages: PG.toDraft(state),
    };
  }
  function isFinished(state) { var p = state.project; return !!p.name && p.finished === p.name; }

  function save(win, state, now, demo) {
    if (state.visit || (!demo && LV.isOver(win))) return; // CH64: the person has signed out, also in another tab
    if (!state.since) state.since = now; // since when this tab has its answers
    var d = toDraft(state), done = isFinished(state);
    // the sign-in ends with the installation: this tab alone remembers what the last page needs
    var mine = done ? Object.assign({}, d, { done: { login: state.login, pulpitUrl: (state.progress && state.progress.pulpitUrl) || '', isPrivate: (state.project.lookup || {}).private, filesUrl: str(state.progress && state.progress.filesUrl) } }) : d;
    store(win, 'sessionStorage', keyOf(demo), JSON.stringify(mine));
    if (demo) return;
    if (done && state.over !== d.projectName) { store(win, 'localStorage', OVER, String(now)); state.over = d.projectName; }
    if (done) state.since = 0; // what this tab starts next is new
    else if (d.since <= Number(store(win, 'localStorage', OVER))) return;
    var kept = done || d.started || state.project.unstarted === d.projectName ? null : keptOf(win, now);
    // another tab has started this very project meanwhile: a tab that does not know it yet must not wipe that out
    if (kept && kept.started && kept.started === d.projectName && placeOf(kept) === placeOf(d)) ['started', 'startedAi', 'startedBy', 'startedUid'].forEach(function (k) { d[k] = kept[k]; });
    store(win, 'localStorage', KEY, done ? null : JSON.stringify(Object.assign({ at: now }, LV.seen(win) ? { left: LV.seen(win) } : null, d, d.ask ? { ask: 0, askBy: '', waiting: false } : null))); // T125: a click makes a project only in the tab it was made in, never days later or for somebody else
  }
  function keyOf(demo) { return demo ? KEY + '.demo' : KEY; }

  /** The installation is being asked for. Kept in the draft: the server goes on when this page is loaded again in the middle, and the lock of the browser ends with the page. */
  function sending(state, name, now) { state.project.startSent = name; state.project.startSentAt = now; state.project.startWindow = name && state.ai ? state.ai.window : ''; }
  /** Our server said no: nothing was started. No answer at all, or a broken one, proves nothing. */
  function refused(state, err) { if (err && err.status && (err.status < 500 || err.code === 'template-not-ready')) sending(state, '', 0); }
  /** An earlier page may have asked for this installation: its progress as soon as the installation is there, null = it is not (then it may be asked for). A server at work is given START_MS since it was asked.
   * `ask(name)` = the question about the progress (app.js); `held` in its answer = the project is installed, but the text of a file has to get there first.
   * The hours of that installation hold: the person may have picked others since, and the message for Claude must not say those. */
  function sentBefore(state, ask, name) {
    var p = state.project;
    if (p.startSent !== name) return Promise.resolve(null);
    var again = function () {
      return ask(name).then(function (r) {
        if (r && r.held || ((r && r.steps) || []).some(function (s) { return s.id === 'issue' && s.state === 'done'; })) { if (p.startWindow) state.ai.window = p.startWindow; return r; }
        var age = Date.now() - p.startSentAt;
        return age >= 0 && age < START_MS ? pause(START_AGAIN_MS).then(again) : null;
      });
    };
    return again();
  }

  function parse(text) { try { var d = JSON.parse(text || 'null'); return d && typeof d === 'object' ? d : null; } catch (e) { return null; } }

  /** The draft of the browser; one that is too old is deleted. */
  function keptOf(win, now) {
    var kept = parse(store(win, 'localStorage', KEY));
    if (kept && (LV.isOld(win, kept.left) || !(kept.at <= now && now - kept.at < KEEP_MS))) { store(win, 'localStorage', KEY, null); kept = null; }
    return kept;
  }

  /** `#project=jana/stock`, the link under the question of a project: its last page, also in a browser that knows nothing about it. The address is cleaned at once; the visit lasts, with the sign-in on GitHub, until the person begins something else (`endVisit`). */
  function visited(win) {
    var m = /^#project=([A-Za-z0-9][A-Za-z0-9-]{0,38}(?:_[A-Za-z0-9]{1,38})?\/[A-Za-z0-9._-]{1,100})$/.exec(String((win.location && win.location.hash) || '')), of = m && m[1];
    if (m) { win.history.replaceState(null, '', win.location.pathname + win.location.search); store(win, 'sessionStorage', VISIT, of); } else of = store(win, 'sessionStorage', VISIT);
    var at = /^([A-Za-z0-9][A-Za-z0-9-]{0,38}(?:_[A-Za-z0-9]{1,38})?)\/([A-Za-z0-9._-]{1,100})$/.exec(of || '');
    if (at && !M.repoProblem(at[2])) return { visit: true, screen: 'building', solo: true, projectName: at[2], aiChoice: 'claude', cameBack: str((parse(store(win, 'sessionStorage', KEY)) || {}).cameBack), done: { login: at[1], filesUrl: filesOf(win, of) } };
    if (of) endVisit(win);
    return null;
  }
  /** CH17: the server said, right before a visit, where the setup files of the project wait; the page of the visit cannot ask. '' = they do not. */
  function keepFiles(win, url) { store(win, 'sessionStorage', FILES, url || null); }
  function filesOf(win, ref) { var url = str(store(win, 'sessionStorage', FILES)); return url.indexOf('https://github.com/' + ref + '/') === 0 ? url : ''; }
  /** T149: this tab lets go of the visit and of a finished project, so the page begins anew, or with an idea begun before. `all` = that idea goes too: only after the person said so, or when there is none. */
  function leave(win, demo, all) {
    var mine = parse(store(win, 'sessionStorage', keyOf(demo))); endVisit(win);
    if (all || (mine && mine.done)) store(win, 'sessionStorage', keyOf(demo), null);
    if (all && !demo) store(win, 'localStorage', KEY, null);
  }
  /** T261: "Another project": after the next load this tab shows the list of the projects, and nothing opens by itself. An idea begun here stays; a finished project does not. */
  function toList(win, demo) {
    var mine = parse(store(win, 'sessionStorage', keyOf(demo)));
    endVisit(win);
    if (mine && mine.projectName === mine.cameBack) ['projectName', 'suggested', 'made', 'born', 'started', 'startedAi', 'startedBy', 'startedUid', 'startSent', 'waiting'].forEach(function (k) { delete mine[k]; }); // the project they are leaving must not take the page back to itself
    store(win, 'sessionStorage', keyOf(demo), JSON.stringify(Object.assign({}, mine && !mine.done ? mine : null, { screen: 'project', returning: true, picking: true, choosing: true, cameBack: '' })));
  }
  function endVisit(win) { store(win, 'sessionStorage', VISIT, null); }
  /** T125: a project was finished in this browser before, so our app is on GitHub already and the sign-in is enough. */
  function known(win) { return !!store(win, 'localStorage', OVER); }
  /** Has the person begun something in this browser, so there is a way back to it after a visit? An idea, an installation that is running, or in this tab only a file: another tab does not have it. */
  function begun(win, now) { return [parse(store(win, 'sessionStorage', KEY)), keptOf(win, now)].some(function (d, n) { return !!d && !d.done && (!!str(d.started) || n === 0 && d.hasFile === true || !!d.build && !!str(d.build.description).trim()); }); }

  /** The draft of this tab, else the one of the browser. `fresh` = the person has just come with a new idea: neither an old draft of another tab nor a finished project of this one may swallow it. */
  function read(win, now, fresh, demo) {
    if (fresh && !demo) endVisit(win);
    var visit = demo ? null : visited(win); if (visit) return visit;
    var mine = parse(store(win, 'sessionStorage', keyOf(demo))), kept = demo ? null : keptOf(win, now);
    if (fresh && mine && mine.done) mine = null;
    return mine || (fresh ? null : kept);
  }

  /** The start of this project does not hold any more (it is gone, it is made again, somebody else is signed in): the idea and the name stay. */
  function unstart(state) {
    Object.assign(state.project, M.freshCheck(), { unstarted: state.project.name, made: '', born: '', ask: 0, askBy: '', byHand: false, started: '', startedAi: '', startedBy: '', startedUid: 0, startSent: '', finished: '', lookup: null, waiting: false });
    state.issueUrl = undefined; state.progress = null; state.fileSent = ''; state.claudeOpened = ''; state.claudeAllowed = ''; state.claudeIds = '';
  }
  /** Is it the account that is signed in now? By its number, which a new name does not change (T101h, #1167); by the name only where one of the numbers is not known (an older draft, a link to a plan). GitHub does not tell the letters of a name apart. */
  function sameAccount(state, login, uid) { return uid > 0 && state.uid > 0 ? uid === state.uid : str(login).toLowerCase() === str(state.login).toLowerCase(); }
  /** Was the project started, or finished, by this account? */
  function isMine(state) { return !M.isStarted(state) || sameAccount(state, state.project.startedBy, state.project.startedUid); }
  /** Who is signed in (`me` of invite.js, null = nobody). Their started project goes on under the name they have now. */
  function signedIn(state, me) { state.login = me ? me.login : null; state.uid = (me && me.uid) || 0; if (me && M.isStarted(state) && isMine(state)) { state.project.startedBy = me.login; state.project.startedUid = state.uid; } if (me) trial(state, me.companies === true || (!!state.trial && M.isStarted(state) && isMine(state))); if (me) firmVisit(state, me); }
  /** CH53: a link to a project of a company (`#project=company/app`) names the company, not a person. Where companies are on, whoever signed in looks at it as at a project of that company; our server asks GitHub whether they may. `visitFirm` = the refusal then speaks about another account. */
  function firmVisit(state, me) {
    if (!state.visit || state.companies !== true || isMine(state)) return;
    state.solo = false; state.company = state.project.startedBy; state.visitFirm = true;
    state.project.startedBy = me.login; state.project.startedUid = state.uid;
  }
  /** T288 (#1653): the way of a company for people of a company in the trial. Our server says who (`companies` of /api/me) and refuses everybody else whatever this page shows. Their installation that runs or is over keeps it without a sign-in (the draft), or its links would lead to another account. */
  function trial(state, on) {
    if (on && !state.trial) { state.trial = { companies: state.companies, officeSetup: state.officeSetup }; state.companies = state.officeSetup = true; }
    if (!on && state.trial) { Object.assign(state, state.trial); state.trial = null; }
  }

  /** T101c: whose the project is: the same name may be with the person and with a company. */
  function placeOf(d) { return d.solo === true ? '' : str(d.company); }
  /** Another tab of this browser has started the same project with the same AI and account. */
  function startedElsewhere(win, state, ai, now) {
    var kept = keptOf(win, now), p = state.project;
    return !!kept && p.unstarted !== p.name && kept.started === p.name && kept.startedAi === ai && sameAccount(state, kept.startedBy, kept.startedUid) && placeOf(kept) === placeOf(state);
  }

  /** Runs `work` while no other tab of this browser runs it; the answer is the one of `work`. `what` = a lock of its own: the text of a file goes also in the middle of a start (T100c), one lock would wait for itself. */
  function alone(win, nav, work, what) {
    var lock = what ? LOCK + '.' + what : LOCK;
    var ran = false, run = function () { ran = true; return work(); };
    if (!nav || !nav.locks || !nav.locks.request) return lease(win, work, lock);
    return nav.locks.request(lock, run).catch(function (e) { if (ran) throw e; return lease(win, work, lock); }); // the browser refuses locks here
  }
  function pause(ms) { return new Promise(function (ok) { setTimeout(ok, ms); }); }
  function lease(win, work, lock) {
    var id = String(Math.random()), holder = function () { return parse(store(win, 'localStorage', lock)); };
    var free = function () { var h = holder(); if (h && h.id === id) store(win, 'localStorage', lock, null); };
    var attempt = function () {
      var h = holder(), now = Date.now();
      if (h && h.until > now && h.until <= now + LEASE_MS) return pause(AGAIN_MS).then(attempt);
      store(win, 'localStorage', lock, JSON.stringify({ id: id, until: now + LEASE_MS }));
      if (!holder()) return Promise.resolve().then(work); // nothing can be stored: there is nothing to share either
      return pause(SETTLE_MS).then(function () { // two tabs may have written at once: the later note wins
        if ((holder() || {}).id !== id) return attempt();
        return Promise.resolve().then(work).then(function (r) { free(); return r; }, function (e) { free(); throw e; });
      });
    };
    return attempt();
  }

  function str(v) { return typeof v === 'string' ? v : ''; }

  /** Puts a draft of this or an older wizard into the state. */
  function apply(state, d) {
    if (!d) return;
    if (Number.isFinite(d.since)) state.since = d.since;
    var p = state.project, known = function (w) { return !!M.aiWindowOf(Object.assign({}, state, { ai: { window: w } })); };
    p.name = str(d.projectName); p.suggested = str(d.suggested); p.started = str(d.started); p.startedAi = M.AIS.indexOf(d.startedAi) >= 0 ? d.startedAi : ''; p.startedBy = str(d.startedBy); p.startedUid = Number.isInteger(d.startedUid) ? d.startedUid : 0; p.made = str(d.made); p.born = str(d.born); p.ask = Number.isFinite(d.ask) ? d.ask : 0; p.askBy = str(d.askBy); p.byHand = d.byHand === true || (d.waiting === true && d.born === undefined); // T125; a draft of an older wizard that waits has its project made by hand
    // the page is loaded again on the way back from GitHub, and a draft of an older wizard behind the project step had its project ready: both go on by themselves once the project is checked.
    // So does a page of the progress that does not say "started": an older wizard never did, and a reload may come while the start is being sent.
    // T261: not the choice of the AI of a project somebody came back to: nobody has asked for an installation there.
    // The start may have been sent already: it is asked about first (`sentBefore`), also for a draft of a wizard that did not note it.
    p.startSent = str(d.startSent) || (d.screen === 'building' && !p.started ? p.name : ''); p.startSentAt = Number.isFinite(d.startSentAt) ? d.startSentAt : 0; p.startWindow = known(d.startWindow) ? d.startWindow : '';
    p.waiting = d.waiting === true || d.screen === 'look' || (d.screen === M.OTHER_AI && d.returning !== true) || (d.screen === 'building' && !p.started);
    state.claudeOpened = str(d.claudeOpened); state.claudeAllowed = str(d.claudeAllowed); state.claudeIds = str(d.claudeIds);
    if (d.build && typeof d.build === 'object') state.build = B.fromDraft(d.build);
    if (M.AIS.indexOf(d.aiChoice) >= 0) state.ai.choice = d.aiChoice;
    if (known(d.aiWindow)) state.ai.window = d.aiWindow; // nothing chosen, half chosen or not known to the released template = any time
    state.hasFile = d.hasFile === true; state.fileSent = str(d.fileSent); state.ideaFor = str(d.ideaFor); state.returning = d.returning === true; state.picking = state.returning && d.picking === true; state.choosing = state.picking && d.choosing === true; state.cameBack = str(d.cameBack); PG.fromDraft(state, d.pages);
    state.company = str(d.company); state.solo = d.solo === true; state.placeBy = str(d.placeBy); // T101a: a draft of an older wizard never asked, so nobody has said it yet; the answers stay
    if (d.trial === true) trial(state, true);
    if (d.done && p.name) finishedBefore(state, d.done);
    state.visit = d.visit === true && isFinished(state);
    state.screen = state.visit ? 'building' : M.draftScreen(d.screen, state); // the page of a visit needs no idea
  }

  /** The last page after a reload: nothing is asked any more, the server has ended the sign-in. */
  function finishedBefore(state, done) {
    var p = state.project;
    state.since = 0; state.over = p.name;
    p.finished = p.name; p.lookup = { exists: true, private: done.isPrivate };
    state.login = str(done.login); p.startedBy = p.startedBy || state.login; state.sessionOver = true;
    state.progress = { steps: ['install', 'ai'].map(function (id) { return { id: id, state: 'done' }; }), pulpitUrl: str(done.pulpitUrl), filesUrl: str(done.filesUrl), kept: true }; // `kept`: remembered, nobody has said it to this page (connections.js)
  }

  return { KEY: KEY, KEEP_MS: KEEP_MS, store: store, save: save, read: read, apply: apply, isFinished: isFinished, isMine: isMine, sameAccount: sameAccount, signedIn: signedIn, endVisit: endVisit, keepFiles: keepFiles, toList: toList, leave: leave, begun: begun, known: known, unstart: unstart, startedElsewhere: startedElsewhere, alone: alone, sending: sending, refused: refused, sentBefore: sentBefore };
});

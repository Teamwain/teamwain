// wizard/js/project.js — the second step "Where do we save the app?" (T100b, #1118): the sign-in, a name made of the idea, and one question of GitHub (make.js) or, the old way, two. There is always ONE main button.
// Pure functions and HTML strings except `freeName`, which asks through the given function. The same file runs in the browser (window.WizardProject) and in the tests (CommonJS).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./model.js'), require('./langs.js'), require('./owner.js'), require('./make.js'));
  else root.WizardProject = factory(root.WizardModel, root.WizardLangs, root.WizardOwner, root.WizardMake);
})(typeof self !== 'undefined' ? self : this, function (M, L, OW, MK) {
  'use strict';

  /** Creating an account is a page of GitHub. It opens in a new tab, so this one stays; whether GitHub leads a new person back is not certain, so the list says where to return. */
  var SIGNUP_URL = 'https://github.com/signup';
  var FALLBACK_NAME = 'my-app';
  var WORDS = 3, WORD_MIN = 3, NAME_MAX = 40, TRIES = 20;
  /** Letters that do not fall apart into a base letter and an accent. */
  var LETTERS = { 'ł': 'l', 'ø': 'o', 'ß': 'ss', 'æ': 'ae', 'œ': 'oe', 'đ': 'd', 'ð': 'd', 'þ': 'th', 'ı': 'i' };

  /** A valid name of the project from the first words of the idea, without prepositions and conjunctions (T149; `all` = with them, as before); an idea without Latin letters gets a plain one. */
  function nameFrom(idea, all) {
    var plain = String(idea || '').toLowerCase().replace(/[łøßæœđðþı]/g, function (c) { return LETTERS[c]; }).normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    var words = plain.split(/[^a-z0-9]+/).filter(function (w) { return w.length >= WORD_MIN; }), telling = all ? words : words.filter(function (w) { return L.SMALL_WORDS.indexOf(w) < 0; });
    words = (telling.length ? telling : words).slice(0, WORDS);
    return words.join('-').slice(0, NAME_MAX).replace(/-+$/, '') || FALLBACK_NAME;
  }
  /** Was this name made of this idea (possibly with a number)? Also by the wizard before T149. */
  function isFrom(name, idea) { return [nameFrom(idea), nameFrom(idea, true)].some(function (base) { return name === base || (name.indexOf(base + '-') === 0 && /^\d+$/.test(name.slice(base.length + 1))); }); }

  /** The first free name: `plan`, `plan-2`, `plan-3`… `look(name)` = the lookup of the backend. A private project our app was never let into cannot be seen: then GitHub itself says so. */
  function freeName(idea, look) {
    var base = nameFrom(idea);
    var next = function (n) {
      var name = n === 1 ? base : base + '-' + n;
      return n >= TRIES ? Promise.resolve(name) : look(name).then(function (r) { return r && r.exists ? next(n + 1) : name; });
    };
    return next(1);
  }

  /** The text of the problem line for a failed call: by the fixed code of the backend, never by a value. `company` (M.companyOf) = the project is the one of a company: only there the words about its account fit (T101c). */
  function problemOf(err, company) {
    var c = err && err.code;
    if (err && err.status === 401) return 'err.expired';
    if (c === 'template-not-ready') return 'err.notReady';
    if (c === 'app-not-installed') return 'err.noApp';
    if (company && c === 'repo-moved') return 'owner.err.moved';
    if (company && c === 'not-a-company') return 'owner.account.unknown';
    if (c === 'issues') return 'err.starting'; // nobody knows whether another start is under way, so the server rather did nothing (T101h)
    if (c === 'not-admin' || c === 'not-from-template' || c === 'repo' || c === 'repo-moved') return 'err.repo'; // moved = it belongs to somebody else now
    if (err && err.status === 429) return 'err.busy';
    return 'err.network';
  }
  /** The project, or our app in it, is not there for this person (any more): deleted, or in a company also renamed, handed over, or their rights were taken away (T101c). A project of a person is asked about on, as before. */
  var GONE = ['repo-moved', 'not-a-company', 'not-admin'];
  function isGone(err, company) { return !!err && (err.status === 404 || err.code === 'app-not-installed' || (!!company && GONE.indexOf(err.code) >= 0)); }

  /** The name belongs to a project of the person that has nothing to do with us. */
  function isTaken(look) { return look.exists === true && look.fromTemplate === false; }

  /** What the person has to do now: the ONE main button. */
  function mainAction(state) {
    var p = state.project, look = p.lookup || {};
    if (p.expired) return 'expired';
    if (p.failures >= M.LOOKUP_FAIL_LIMIT) return 'retry';
    if (p.refused || look.company === false) return 'refused';
    if (isTaken(look)) return 'rename';
    if (M.scopeTooWide(look)) return 'narrow';
    if (M.projectReady(look)) return state.handover && look.installed === true && look.aiConnected !== false ? 'file' : 'next'; // T73f: a finished project = the person came back
    return look.exists || p.waiting ? 'install' : 'create';
  }

  /** The name of the tab. GitHub does not send the person back after it made the project, so meanwhile this tab calls among the others (T123, #1271: Filip got lost there). */
  function tabTitle(state, dict) { return (state.screen === 'project' && state.project.waiting && dict['project.tab']) || dict.title || 'teamwain'; }

  // ---- T261 (#1589): "I already have a project" shows the projects of the person, nobody has to remember a name ----
  /** From so many projects on there is a field to search in them. */
  var SEARCH_OVER = 10;
  /** Does the second step show the list? `state.picking` = the person pressed "I already have a project" and has not picked one nor asked for the field of the name. `state.mine` is in memory only: never in the draft, an address or the console. */
  function picks(state) { return state.returning === true && state.picking === true; }
  /** The heading of whoever comes back: nothing new is made. A name that leads nowhere may still become a new project (owner.js), so there the usual heading stays. */
  function comesBack(state) { return picks(state) || (state.returning === true && (state.project.lookup || {}).exists !== false); }
  /** The projects the page can open (one of a company only where the projects of companies are on), narrowed by what is searched. */
  function listed(state, all) {
    var mine = state.mine || {}, q = all ? '' : String(mine.q || '').trim().toLowerCase();
    return (mine.projects || []).filter(function (r) { return (state.companies === true || r.indexOf('/') < 0) && r.toLowerCase().indexOf(q) >= 0; });
  }
  /** Whoever comes back has typed the name of a project that is set up: it opens as from the list, a new wish is only offered there (a file here too: the last page has no button for it). `aiConnected` does not decide: `false` from the server also means "not proven", `enter` below asks about it. Not for a company nor while an approved file waits. */
  function opensNamed(state) {
    var look = state.project.lookup || {};
    return state.returning === true && state.handover === true && !!state.login && !M.companyOf(state) && M.projectReady(look) && !isTaken(look) && look.installed === true && !(M.withFile(state) && (state.first || {}).text);
  }
  /** Why a project may be missing, and the page of GitHub where the person lets us into it. */
  function access(state, tr, cfg, h) {
    var url = M.installSettingsUrl((state.mine || {}).installationId), label = tr('project.step2.button');
    return '<p class="hint">' + h.esc(tr('project.mine.why')) + '</p>' + (url ? h.link(url, 'btn', label) : '<a class="btn" data-action="login" href="' + h.esc(cfg.startUrl || '#') + '">' + h.esc(label) + '</a>');
  }
  function list(state, tr, cfg, h) {
    var esc = h.esc, mine = state.mine || {}, all = listed(state, true), some = listed(state), say = function (key) { return '<p class="checking" role="status">' + esc(tr(key)) + '</p>'; };
    var button = function (action, key, cls) { return '<button type="button" class="' + cls + '" data-action="' + action + '">' + esc(tr(key)) + '</button>'; };
    if (state.project.expired) return checkMessage(state, tr, cfg, esc);
    if (!mine.projects) return say('project.mine.loading') + '<div class="asides">' + button('mine-by-name', 'project.mine.name', 'btn quiet link-like') + '</div>';
    if (mine.opening && mine.direct) return say('project.mine.opening'); // CH63: a card of the gallery was pressed, so no list flashes before the app
    var out = mine.other ? '<p class="problem" role="alert">' + esc(tr('project.mine.other', { repo: mine.other })) + '</p>' : '';
    if (!all.length) return out + '<p>' + esc(tr('project.mine.none')) + '</p><div class="row">' + button('mine-new', 'building.done.new', 'btn main') + '</div>' + access(state, tr, cfg, h) + '<div class="asides">' + button('mine-by-name', 'project.mine.name', 'btn quiet link-like') + '</div>';
    if (all.length > SEARCH_OVER) out += '<div class="field"><label for="f-mine">' + esc(tr('project.mine.search')) + '</label><input id="f-mine" data-field="mine" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" value="' + esc(mine.q || '') + '"></div>';
    out += '<div class="cards" id="mine">' + some.map(function (r) { return '<button type="button" class="card example" id="mine-' + esc(r) + '" data-action="open-mine" data-repo="' + esc(r) + '"' + (mine.opening ? ' disabled' : '') + '>' + esc(r) + '</button>'; }).join('') + '</div>';
    return out + (mine.opening ? say('project.mine.opening') : some.length ? '' : '<p role="status">' + esc(tr('project.mine.nothing')) + '</p>') + '<div class="asides">' + button('mine-by-name', 'project.mine.name', 'btn quiet link-like') + '</div>';
  }

  /** A new idea never goes into a project that was opened from the list: its name and place are forgotten, the idea stays. A project that is just being made is the one of this idea. */
  function leave(state) {
    if (!state.project.making) Object.assign(state.project, M.freshCheck(), { name: '', suggested: '', lookup: null, waiting: false, checking: false, made: '', born: '', ask: 0, askBy: '', byHand: false });
    if (state.returning) { state.solo = false; state.company = ''; } // whose the opened one was says nothing about the next one
    state.returning = state.picking = state.choosing = false; state.cameBack = ''; state.mine = null; state.problem = null;
  }

  /**
   * The glue of the list. `o`: state, api(), paint, save, unstart (draft.js), look() = ask about the named project, go(screen), waits() = an approved file waits for its project, visit('owner/name') = the last page of a finished project.
   * A list that cannot be read never stands in the way: the field of the name comes instead.
   */
  function createPicker(o) {
    var state = o.state, turn = 0;
    /** The field of the name, as it was before the list. A name made of the idea is not a project the person has. */
    function byName(name) {
      var p = state.project; turn += 1; state.picking = false;
      if (name && M.isStarted(state) && p.name !== name) o.unstart(state);
      if (name || (p.name && p.name === p.suggested && !M.isStarted(state))) Object.assign(p, M.freshCheck(), { name: name || '', suggested: '', lookup: null, waiting: false });
      if (state.mine) state.mine.opening = '';
      o.save(); o.paint(); if (p.name) o.look();
    }
    /** `quiet` = the person is back at the page (from GitHub, where they may have let us in): the list is read again and nothing opens by itself. */
    function load(quiet) {
      var mine = turn += 1, stale = function () { return mine !== turn || state.screen !== 'project' || !picks(state); };
      if (!quiet) { state.mine = {}; o.paint(); }
      return o.api().mine().then(function (r) {
        if (stale()) return null;
        state.mine = { projects: r.projects, installationId: r.installationId, q: (state.mine || {}).q };
        var all = listed(state, true);
        if (!quiet && !state.choosing && all.length === 1 && !r.more) return open(all[0]);
        o.paint(); return null;
      }, function (err) {
        if (stale()) return;
        if (err && err.status === 401) { state.project.expired = true; o.paint(); return; }
        if (quiet && (state.mine || {}).projects) return; // the list that is there still holds; without one the page would wait for ever
        state.mine = { failed: true }; byName();
      });
    }
    /** The last page of a finished project; what was begun here stays in the draft, behind the first step. */
    function visit(name, files, firm) { state.returning = state.picking = state.choosing = false; state.cameBack = name; state.screen = 'build'; o.save(); o.visit((firm || state.login) + '/' + name, files); }
    /** To what the person deals with: a plan or a change (the last page), else how far the building is, else the project step with the name filled in. */
    function open(ref, gallery) { return listed(state, true).indexOf(ref) < 0 || state.mine.opening ? Promise.resolve() : enter(ref, false, gallery === true); }
    /** The same for the name in the field (`typed`), which is in no list. */
    function openNamed() { var name = state.project.name; return !opensNamed(state) || o.waits() || (state.mine || {}).opening === name ? Promise.resolve() : enter(name, true); }
    function enter(ref, typed, gallery) {
      var at = ref.indexOf('/'), firm = at < 0 ? '' : ref.slice(0, at), name = ref.slice(at + 1), mine = turn += 1;
      var stale = function () {
        if (mine === turn && state.screen === 'project' && (typed ? !state.picking && state.project.name === name : picks(state))) return false;
        if (mine === turn) state.mine.opening = ''; // the person went on: the button is free again
        return true;
      };
      state.mine = Object.assign(state.mine || {}, { opening: ref, other: '', direct: gallery === true }); state.problem = null; o.paint();
      var named = function () { if (firm) state.solo = false; if (state.companies) OW.setCompany(state, firm, o.unstart); byName(name); };
      return o.api().lookup(ref).then(function (look) {
        if (stale()) return null;
        if (!typed && look.exists && look.fromTemplate === false) { Object.assign(state.mine, { opening: '', other: ref, projects: state.mine.projects.filter(function (r) { return r !== ref; }) }); o.paint(); return null; }
        if (firm && state.companies && state.handover && !typed && look.exists && look.installed === true && look.aiConnected === true && (gallery || !o.waits())) return visit(name, look.filesUrl, firm); // CH54: a finished app of the company opens like one of the person
        if (firm || !state.handover || !M.projectReady(look) || typeof look.installed !== 'boolean') return named();
        if (look.installed && look.aiConnected === true && (gallery || !o.waits())) return visit(name, look.filesUrl); // from the gallery the person wants to see this app; the file waits for its own
        if (o.waits()) return named();
        return o.api().progress(ref).then(function (r) {
          if (stale()) return;
          var is = function (id, st) { return r.steps.some(function (s) { return s.id === id && (!st || s.state === st); }); };
          if (!is('issue', 'done') || !is('ai')) { // nothing was started in it, or with another AI: the project step knows the way on, and for one that is set up the page where its AI is connected
            if (!look.installed) { named(); return; }
            if (M.isStarted(state) && state.project.name !== name) o.unstart(state);
            Object.assign(state.project, M.freshCheck(), { name: name, suggested: '', lookup: look, waiting: false }); state.mine.opening = ''; state.picking = state.choosing = false; state.cameBack = name; o.go(M.OTHER_AI); return;
          }
          if (r.steps.every(function (s) { return s.state === 'done'; })) { visit(name, r.filesUrl); return; } // connected a moment ago: this answer has narrowed the sign-in to the plan of this project
          if (state.companies) OW.setCompany(state, '', o.unstart);
          if (M.isStarted(state) && state.project.name !== name) o.unstart(state);
          Object.assign(state.project, M.freshCheck(), { name: name, suggested: '', lookup: look, waiting: false, started: name, startedAi: 'claude', startedBy: state.login, startedUid: state.uid });
          state.ai.choice = 'claude'; state.returning = state.picking = state.choosing = false; state.cameBack = name; o.go('building');
        }, function (err) { if (!stale() && !(err && err.status === 401)) state.problem = problemOf(err); throw err; }); // the project step does not ask about the progress, so it is said here
      }).catch(function (err) { if (stale()) return; if (err && err.status === 401) { state.project.expired = true; o.paint(); } else named(); }); // the project step asks again and says what is wrong
    }
    return {
      load: load, open: open,
      search: function (v) { if (state.mine) { state.mine.q = v; o.paint(); } },
      actions: { 'open-mine': function (el) { open(el.getAttribute('data-repo')); }, 'open-named': openNamed, 'mine-by-name': function () { byName(); }, 'mine-again': function () { state.picking = true; load(); }, 'mine-new': function () { state.returning = state.picking = false; o.go('build'); } },
    };
  }

  /** `h` = the helpers of render.js: esc, link, nav, problem, input, addButtons. */
  function render(state, tr, cfg, h) {
    var esc = h.esc, p = state.project, look = p.lookup || {}, main = mainAction(state), open = OW.open(state), v = MK.view(state); // v: the project is made by our server (T125); open: the account of the company (T101c)
    var back = h.nav(tr, { back: true, backLabel: 'project.back' });
    if (OW.stops(state) && !open) return '<h2>' + esc(tr(OW.words(state).title)) + '</h2>' + h.problem(state, tr) + OW.company(state, tr, cfg, h) + back;
    var note = L.projectLang(state.lang) !== state.lang ? '<p class="hint" role="note">' + esc(tr('project.lang')) + '</p>' : ''; // T92r: a language a project cannot have
    var came = comesBack(state), out = '<h2>' + esc(tr(came ? 'project.mine.title' : 'project.title')) + '</h2><p class="lead">' + esc(tr(came ? 'project.mine.lead' : open ? 'owner.lead' : 'project.lead')) + '</p>' + (came ? '' : note) + h.problem(state, tr);
    if ((state.solo || open) && (look.exists === false || (!look.exists && !M.isStarted(state) && (!state.returning || main === 'create')))) back = OW.line(state, tr, h) + back; // nothing is made yet: whose it will be, and the way back to the company; always beside the button that makes it
    if (!state.login) return out + signIn(state, tr, cfg, h, v) + back;
    if (picks(state)) return out + '<p class="signed">' + esc(tr('project.signedIn', { login: state.login })) + '</p>' + list(state, tr, cfg, h) + h.nav(tr, { back: true, backLabel: 'project.back' });
    var button = function (key) { return '<button type="button" class="btn main" disabled>' + esc(tr(key)) + '</button>'; };
    var createUrl = M.repoProblem(p.name) ? '' : M.createRepoUrl(cfg, M.ownerOf(state), p.name);
    out += '<p class="signed">' + esc(tr('project.signedIn', { login: state.login })) + '</p>' + (open ? OW.field(state, tr, h, cfg.siteUrl) : '') + (open && !M.mayMake(state) && !state.returning ? '' : v ? folded(state, tr, h, look) : name(state, tr, h, look)) + (state.returning && state.mine ? (state.mine.failed ? '<p class="hint" role="status">' + esc(tr('project.mine.failed')) + '</p><button type="button" class="btn" data-action="mine-again">' + esc(tr('project.check.retry')) + '</button>' : M.projectReady(look) ? '' : access(state, tr, cfg, h)) : '') + checkMessage(state, tr, cfg, esc);
    if (v) return out + (v === 'first' || v === 'allow' ? rights(tr, cfg, h) : '') + MK.button(state, tr, cfg, h, v) + (v === 'first' || v === 'allow' ? OW.request(state, tr, h, true) : '') + (v === 'busy' ? '' : back);
    var fileFirst = !opensNamed(state) && state.returning && !M.companyOf(state) && state.handover && look.installed === true && (main === 'file' || main === 'next'); // an approved file waits: it goes first, also while Claude is not proven, and a new wish is not offered here either
    if (opensNamed(state)) {
      var opening = !!state.mine && state.mine.opening === p.name;
      out += '<section class="card"><h3>' + esc(tr('add.running.title')) + '</h3><p>' + esc(tr('project.mine.open.text')) + '</p><div class="row"><button type="button" class="btn main" data-action="open-named"' + (opening ? ' disabled' : '') + '>' + esc(tr('project.mine.open')) + '</button><button type="button" class="btn" data-action="add-file">' + esc(tr('add.file')) + '</button></div>' + (opening ? '<p class="checking" role="status">' + esc(tr('project.mine.opening')) + '</p>' : '') + '</section>';
    } else if (fileFirst) {
      out += '<section class="card"><h3>' + esc(tr('add.running.title')) + '</h3><div class="row"><button type="button" class="btn main" data-action="add-file">' + esc(tr('add.file')) + '</button></div></section>';
    } else if (main === 'file' || (main === 'next' && look.installed === true && state.handover)) {
      out += '<section class="card"><h3>' + esc(tr('add.running.title')) + '</h3><p>' + esc(tr('add.running.text')) + '</p>' + h.addButtons(tr, true, 'add.wish', main === 'next') + '</section>';
    } else if (open && (!M.mayMake(state) || main === 'refused')) {
      out += button('project.step1.button');
    } else if (!M.mayMake(state) || (!look.exists && !state.solo && !open)) { // T101a: a new project is not made for a company here: who came back named one that is not set up, or a started one is still being looked for
      if (p.lookup && ['create', 'install', 'narrow', 'next'].indexOf(main) >= 0) return out + '<section class="card">' + OW.company(state, tr, cfg, h) + '</section>' + back;
    } else {
      out += asks(state, tr, h, look, createUrl);
      if (main === 'create') out += createUrl && !p.checking ? h.link(createUrl, 'btn main', tr('project.step1.button'), ' data-action="open-create"') : button('project.step1.button');
      if (main === 'install') out += look.installUrl ? rights(tr, cfg, h) + h.link(look.installUrl, 'btn main', tr('project.step2.button'), ' data-action="open-install"', true) : button('project.step2.button');
      if (MK.lost(state)) out += '<button type="button" class="btn quiet link-like" data-action="make-again">' + esc(tr('project.make.button')) + '</button>'; // the person deleted it meanwhile
    }
    if (main === 'narrow') out += narrow(state, tr, h, look);
    if (main === 'next' && !opensNamed(state)) out += '<button type="button" class="' + (fileFirst ? 'btn' : 'btn main') + '" data-action="next">' + esc(tr('nav.next')) + '</button>';
    if (look.exists && !isTaken(look) && (look.private === false || (look.private === true && M.projectReady(look)))) out += '<p class="hint" role="note">' + esc(tr(look.private ? 'project.privateWarning' : 'project.publicNote')) + '</p>';
    return out + back;
  }

  /** T222 (#1465): what the person lets us do and what we still cannot, above every button that leads to a page of GitHub that asks for it. The words follow worker/github-app.json (project-rights.test.mjs); what they leave out (the logs and saved results of a run, which we could open and do not) says the page behind the link. */
  function rights(tr, cfg, h) {
    var site = String(cfg.siteUrl || '').replace(/\/+$/, '');
    return '<p class="hint rights">' + h.esc(tr('project.rights')) + (site ? ' ' + h.link(site + '/security', '', tr('project.rights.more'), ' hreflang="en"') : '') + '</p>';
  }

  function signIn(state, tr, cfg, h, v) {
    var esc = h.esc;
    return rights(tr, cfg, h) + (v ? MK.button(state, tr, cfg, h, v) : '') + '<div class="row">' + (v ? '' : '<a class="btn main" data-action="login" href="' + esc(cfg.loginUrl || '#') + '">' + esc(tr('project.login')) + '</a>')
      + '<button type="button" class="btn" data-action="no-account" aria-expanded="' + (state.accountOpen ? 'true' : 'false') + '">' + esc(tr('project.account')) + '</button>' + (v ? MK.have(state, tr, cfg, h) : '') + '</div>'
      + (state.accountOpen ? '<section class="card soft" id="no-account"><h3>' + esc(tr('project.account.title')) + '</h3><ol class="how">' + [1, 2, 3].map(function (n) { return '<li>' + esc(tr('project.account.' + n)) + '</li>'; }).join('') + '</ol>'
        + h.link(SIGNUP_URL, 'btn', tr('project.account.button')) + '</section>' : '');
  }

  /** The name is made for the person, so it only stands there; one click opens the field. A name with a trouble is open at once. */
  function folded(state, tr, h, look) {
    var p = state.project; if (!p.name && !state.nameOpen) return '';
    return '<details class="help" id="project-name"' + (state.nameOpen || M.repoProblem(p.name) ? ' open' : '') + '><summary class="link">' + h.esc(tr('project.name.label') + ': ' + p.name) + '</summary>' + name(state, tr, h, look) + '</details>';
  }
  /** The field with the suggestion; a name GitHub does not take, or one that is used already, says so at the field. */
  function name(state, tr, h, look) {
    var taken = isTaken(look), shape = state.errors && state.errors.repoName;
    var err = taken ? 'project.name.taken' : shape ? 'project.name.rule' : OW.nameProblem(state);
    var ours = !!state.project.suggested, about = [ours && 'hint-repoName', err && 'err-repoName'].filter(Boolean).join(' '); // T248: "I already have a project" suggests nothing, the person types the name
    return '<div class="field"><label for="f-repoName">' + h.esc(tr('project.name.label')) + '</label><input id="f-repoName" data-field="repoName" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" value="' + h.esc(state.project.name) + '"' + (state.project.making ? ' disabled' : '')
      + (err ? ' aria-invalid="true"' : '') + (about ? ' aria-describedby="' + about + '"' : '') + '>' + (ours ? '<p class="hint after" id="hint-repoName">' + h.esc(tr('project.name.hint')) + '</p>' : '')
      + (err ? '<p class="err" id="err-repoName" role="alert">' + h.esc(tr(err)) + '</p>' : '') + '</div>';
  }

  /** The two questions of GitHub. A tick only on proof: a private project cannot be seen before our app is let in, so until then the first one offers the way back to GitHub. */
  function asks(state, tr, h, look, createUrl) {
    var esc = h.esc, p = state.project, born = !!p.name && p.born === p.name, made = born || (look.exists && !isTaken(look)), opened = !look.exists && (born || p.waiting); // born = made by our server, only our app does not see it
    var item = function (n, st, key, text, more) {
      return '<li class="' + st + '"><span class="mark" aria-hidden="true">' + (st === 'done' ? '✓' : n) + '</span><div><b>' + esc(tr(key)) + '</b>' + (st === 'done' ? '<span class="sr"> ' + esc(tr('building.state.done')) + '</span>' : '') + '<p' + (opened && st === 'now' ? ' role="status"' : '') + '>' + esc(text) + '</p>' + (more || '') + '</div></li>';
    };
    var ready = M.projectReady(look), second = made || opened;
    return '<h3>' + esc(tr('project.asks')) + '</h3><ol class="asks">'
      + item(1, made ? 'done' : second ? 'open' : 'now', 'project.step1.title', tr(opened && !born ? 'project.waiting.repo' : OW.open(state) ? 'owner.step1' : 'project.step1.text'), opened && !born && createUrl ? h.link(createUrl, 'link', tr('project.step1.again'), ' data-action="open-create"') : '')
      + item(2, ready ? 'done' : second ? 'now' : 'open', 'project.step2.title', opened ? tr('project.step2.textPick', { repo: p.name }) : tr('project.step2.text'), OW.request(state, tr, h)) + '</ol>';
  }

  /** The app sees every project of the person: it has to be narrowed down to this one. */
  function narrow(state, tr, h, look) {
    return '<section class="card failure" role="alert"><h3>' + h.esc(tr('project.scopeAll.title')) + '</h3><p>' + h.esc(tr('project.scopeAll.text', { repo: state.project.name })) + '</p>'
      + h.link(M.installSettingsUrl(look.installationId, M.companyOf(state)), 'btn main', tr('project.scopeAll.button')) + (M.companyOf(state) ? '<p class="hint">' + h.esc(tr('owner.scope')) + '</p>' : '') + '<p class="checking" role="status">' + h.esc(tr('project.waiting.scope')) + '</p></section>';
  }

  /** Visible failure of the check (never swallowed): an expired sign-in -> link to sign in again; 3 failed checks in a row -> the reason and "Try again". */
  function checkMessage(state, tr, cfg, esc) {
    var p = state.project;
    if (p.expired) {
      return '<section class="card failure" role="alert"><h3>' + esc(tr('project.expired.title')) + '</h3><p>' + esc(tr('project.expired.text')) + '</p>'
        + '<a class="btn main" data-action="login" href="' + esc(cfg.loginUrl || '#') + '">' + esc(tr('project.expired.button')) + '</a></section>';
    }
    if (p.failures >= M.LOOKUP_FAIL_LIMIT) {
      return '<section class="card failure" role="alert"><p>' + esc(tr('project.check.failed', { reason: p.reason || 'network' })) + '</p>'
        + '<button type="button" class="btn main" data-action="retry-lookup">' + esc(tr('project.check.retry')) + '</button></section>';
    }
    return '';
  }

  return { SIGNUP_URL: SIGNUP_URL, FALLBACK_NAME: FALLBACK_NAME, nameFrom: nameFrom, isFrom: isFrom, freeName: freeName, isTaken: isTaken, isGone: isGone, problemOf: problemOf, mainAction: mainAction, picks: picks, listed: listed, leave: leave, createPicker: createPicker, SEARCH_OVER: SEARCH_OVER, tabTitle: tabTitle, access: access, render: render };
});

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

  /** `h` = the helpers of render.js: esc, link, nav, problem, input, addButtons. */
  function render(state, tr, cfg, h) {
    var esc = h.esc, p = state.project, look = p.lookup || {}, main = mainAction(state), open = OW.open(state), v = MK.view(state); // v: the project is made by our server (T125); open: the account of the company (T101c)
    var back = h.nav(tr, { back: true, backLabel: 'project.back' });
    if (OW.stops(state) && !open) return '<h2>' + esc(tr('owner.stop.title')) + '</h2>' + h.problem(state, tr) + OW.company(state, tr, cfg, h) + back;
    var note = L.projectLang(state.lang) !== state.lang ? '<p class="hint" role="note">' + esc(tr('project.lang')) + '</p>' : ''; // T92r: a language a project cannot have
    var out = '<h2>' + esc(tr('project.title')) + '</h2><p class="lead">' + esc(tr(open ? 'owner.lead' : 'project.lead')) + '</p>' + note + h.problem(state, tr);
    if ((state.solo || open) && (look.exists === false || (!look.exists && !M.isStarted(state) && (!state.returning || main === 'create')))) back = OW.line(state, tr, h) + back; // nothing is made yet: whose it will be, and the way back to the company; always beside the button that makes it
    if (!state.login) return out + signIn(state, tr, cfg, h, v) + back;
    var button = function (key) { return '<button type="button" class="primary" disabled>' + esc(tr(key)) + '</button>'; };
    var createUrl = M.repoProblem(p.name) ? '' : M.createRepoUrl(cfg, M.ownerOf(state), p.name);
    out += '<p class="signed">' + esc(tr('project.signedIn', { login: state.login })) + '</p>' + (open ? OW.field(state, tr, h) : '') + (open && !M.mayMake(state) && !state.returning ? '' : v ? folded(state, tr, h, look) : name(state, tr, h, look)) + checkMessage(state, tr, cfg, esc);
    if (v) return out + MK.button(state, tr, cfg, h, v) + (v === 'first' || v === 'allow' ? OW.request(state, tr, h, true) : '') + (v === 'busy' ? '' : back);
    if (main === 'file' || (main === 'next' && look.installed === true && state.handover)) {
      out += '<section class="card"><h3>' + esc(tr('add.running.title')) + '</h3><p>' + esc(tr('add.running.text')) + '</p>' + h.addButtons(tr, true, 'add.wish', main === 'next') + '</section>';
    } else if (open && (!M.mayMake(state) || main === 'refused')) {
      out += button('project.step1.button');
    } else if (!M.mayMake(state) || (!look.exists && !state.solo && !open)) { // T101a: a new project is not made for a company here: who came back named one that is not set up, or a started one is still being looked for
      if (p.lookup && ['create', 'install', 'narrow', 'next'].indexOf(main) >= 0) return out + '<section class="card">' + OW.company(state, tr, cfg, h) + '</section>' + back;
    } else {
      out += asks(state, tr, h, look, createUrl);
      if (main === 'create') out += createUrl && !p.checking ? h.link(createUrl, 'primary btn', tr('project.step1.button'), ' data-action="open-create"') : button('project.step1.button');
      if (main === 'install') out += look.installUrl ? h.link(look.installUrl, 'primary btn', tr('project.step2.button'), ' data-action="open-install"', true) : button('project.step2.button');
      if (MK.lost(state)) out += '<button type="button" class="quiet link-like" data-action="make-again">' + esc(tr('project.make.button')) + '</button>'; // the person deleted it meanwhile
    }
    if (main === 'narrow') out += narrow(state, tr, h, look);
    if (main === 'next') out += '<button type="button" class="primary" data-action="next">' + esc(tr('nav.next')) + '</button>';
    if (look.exists && !isTaken(look) && (look.private === false || (look.private === true && M.projectReady(look)))) out += '<p class="hint" role="note">' + esc(tr(look.private ? 'project.privateWarning' : 'project.publicNote')) + '</p>';
    return out + back;
  }

  function signIn(state, tr, cfg, h, v) {
    var esc = h.esc;
    return (v ? MK.button(state, tr, cfg, h, v) : '') + '<div class="row">' + (v ? '' : '<a class="primary btn" data-action="login" href="' + esc(cfg.loginUrl || '#') + '">' + esc(tr('project.login')) + '</a>')
      + '<button type="button" class="ghost tall" data-action="no-account" aria-expanded="' + (state.accountOpen ? 'true' : 'false') + '">' + esc(tr('project.account')) + '</button>' + (v ? MK.have(state, tr, cfg, h) : '') + '</div>'
      + (state.accountOpen ? '<section class="card soft" id="no-account"><h3>' + esc(tr('project.account.title')) + '</h3><ol class="how">' + [1, 2, 3].map(function (n) { return '<li>' + esc(tr('project.account.' + n)) + '</li>'; }).join('') + '</ol>'
        + h.link(SIGNUP_URL, 'ghost btn', tr('project.account.button')) + '</section>' : '');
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
    return '<div class="field"><label for="f-repoName">' + h.esc(tr('project.name.label')) + '</label><input id="f-repoName" data-field="repoName" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" value="' + h.esc(state.project.name) + '"' + (state.project.making ? ' disabled' : '')
      + (err ? ' aria-invalid="true"' : '') + ' aria-describedby="hint-repoName' + (err ? ' err-repoName' : '') + '"><p class="hint after" id="hint-repoName">' + h.esc(tr('project.name.hint')) + '</p>'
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
      + h.link(M.installSettingsUrl(look.installationId, M.companyOf(state)), 'primary btn', tr('project.scopeAll.button')) + (M.companyOf(state) ? '<p class="hint">' + h.esc(tr('owner.scope')) + '</p>' : '') + '<p class="wait" role="status">' + h.esc(tr('project.waiting.scope')) + '</p></section>';
  }

  /** Visible failure of the check (never swallowed): an expired sign-in -> link to sign in again; 3 failed checks in a row -> the reason and "Try again". */
  function checkMessage(state, tr, cfg, esc) {
    var p = state.project;
    if (p.expired) {
      return '<section class="card failure" role="alert"><h3>' + esc(tr('project.expired.title')) + '</h3><p>' + esc(tr('project.expired.text')) + '</p>'
        + '<a class="primary btn" data-action="login" href="' + esc(cfg.loginUrl || '#') + '">' + esc(tr('project.expired.button')) + '</a></section>';
    }
    if (p.failures >= M.LOOKUP_FAIL_LIMIT) {
      return '<section class="card failure" role="alert"><p>' + esc(tr('project.check.failed', { reason: p.reason || 'network' })) + '</p>'
        + '<button type="button" class="primary" data-action="retry-lookup">' + esc(tr('project.check.retry')) + '</button></section>';
    }
    return '';
  }

  return { SIGNUP_URL: SIGNUP_URL, FALLBACK_NAME: FALLBACK_NAME, nameFrom: nameFrom, isFrom: isFrom, freeName: freeName, isTaken: isTaken, isGone: isGone, problemOf: problemOf, mainAction: mainAction, tabTitle: tabTitle, render: render };
});

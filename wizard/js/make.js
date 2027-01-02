// wizard/js/make.js — the project made by our server after one click (T125, #1276): GitHub is asked about once, or not at all by whoever has our app already. The old way (two pages of GitHub, project.js) stays for the day GitHub says no.
// Pure functions and HTML strings, and `make`, which asks through the given api. The same file runs in the browser (window.WizardMake) and in the tests (CommonJS).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./model.js'));
  else root.WizardMake = factory(root.WizardModel);
})(typeof self !== 'undefined' ? self : this, function (M) {
  'use strict';

  /** So many answers "there is no such project" about one we have just made: GitHub needs a moment. After them the person lets our app in by hand. */
  var UNSEEN_LIMIT = 8;
  /** A copy of the template takes GitHub a while and our server waits for it only so long: the same start is asked for again. Nothing was started by an answer `template-not-ready`. */
  var READY_TRIES = 6;
  /** A click holds this long: the way over GitHub and back, a new account included. Whoever comes back later presses the button again. */
  var ASK_MS = 15 * 60 * 1000;

  /** Is a project made here at all? Only for a person who is here for themselves (T101a), or for the company they named (T101h: our server says `make` about one only while its projects are on), who wants a new one, and GitHub has not refused it. */
  function open(state) { return (state.solo === true || !!M.companyOf(state)) && state.returning !== true && state.project.byHand !== true; }

  /** Is there a click that still holds? Only one of this tab (draft.js never puts it into the shared storage), not an old one, and of the account that is signed in now. */
  function asked(state) { var p = state.project, age = Date.now() - p.ask; return p.ask > 0 && age >= 0 && age < ASK_MS && (!p.askBy || String(p.askBy).toLowerCase() === String(state.login || '').toLowerCase()); }
  /** A click made before the sign-in belongs to the first account that signs in after it, and to no other. */
  function bind(state) { var p = state.project; if (p.ask && !p.askBy && state.login) p.askBy = state.login; }
  /** The person said no on GitHub, chose a plain sign-in, left the step, or the sign-in ended: nothing may be made without a new click. */
  function forget(state) { var p = state.project; if (!p.ask || p.making) return; p.ask = 0; p.askBy = ''; if (!M.isStarted(state) && p.born !== p.name) p.waiting = false; }

  /** What the second step shows, '' = the old way: `sign` nobody is signed in, `first` our app is not on GitHub yet, `allow` it is, but may not make projects yet, `now` one click is enough, `busy` it is being made, `wait` nothing is known yet, `stopped` project.js says what went wrong. */
  function view(state) {
    var p = state.project, look = p.lookup, ask = asked(state);
    if (!open(state)) return '';
    if (!state.login) return M.isStarted(state) || M.companyOf(state) ? '' : 'sign'; // the page of GitHub for the first visit is for the account of a person
    if (p.refused || (look && look.company === false)) return ''; // owner.js says why at the field
    if (p.expired || p.failures >= M.LOOKUP_FAIL_LIMIT) return 'stopped';
    if (p.making) return 'busy';
    if (p.born && p.born === p.name && !M.projectReady(look)) return state.unseen > UNSEEN_LIMIT ? '' : 'busy';
    if (look && look.exists) return '';
    if (!look) return M.isStarted(state) || (p.waiting && !ask) ? '' : ask ? 'busy' : 'wait';
    return { now: ask ? 'busy' : 'now', install: 'first', allow: M.installSettingsUrl(look.installationId) ? 'allow' : '' }[look.make] || '';
  }

  /** The click is behind us and nothing stands in the way. The answer about the name belongs to this very name (app.js drops a late one). */
  function due(state) { var p = state.project, look = p.lookup || {}; return open(state) && asked(state) && !p.making && p.born !== p.name && look.exists === false && look.make === 'now' && !M.repoProblem(p.name); }

  /** The click that leads to GitHub, or straight to the making. Only this ever makes a project: a draft of an older wizard does not have it. */
  function ask(state) { var p = state.project; p.ask = Date.now(); p.askBy = state.login || ''; p.waiting = true; state.problem = null; }
  /** We made the project, but GitHub does not show it for long: our app is not in it, or the person deleted it. The first is solved by letting the app in, the second by `again`: like a project that never was, with a new click. */
  function lost(state) { var p = state.project; return open(state) && !!p.name && p.born === p.name && state.unseen > UNSEEN_LIMIT && !!p.lookup && p.lookup.exists === false; }
  function again(state) { var p = state.project; p.born = p.made = ''; state.unseen = 0; ask(state); }
  /** "I'll create it myself": the old way, for whoever does not want to give the new right. */
  function byHand(state) { forget(state); state.project.byHand = true; state.problem = null; }

  /** `o`: api, save, paint, look (= ask about the project now), unstart (draft.js), ms (between two tries while the first request of the click is still at work). Our server answers with the name that was free. */
  function make(state, o) {
    var p = state.project, name = p.name, by = p.ask, ref = M.refOf(state, name), other = function () { return M.refOf(state, p.name) !== ref; };
    if (p.making) return Promise.resolve();
    if (M.isStarted(state)) { o.unstart(state); } // it is gone: a new one is made in its place
    Object.assign(p, M.freshCheck(), { making: true, waiting: true, ask: by || Date.now() }); state.problem = null; state.unseen = 0; o.save(); o.paint();
    return whenReady(function () { return o.api.makeProject(ref); }, o.ms || 3000, 'make-busy').then(function (r) {
      p.making = false; p.ask = 0; if (other()) return;
      p.name = p.suggested = p.made = p.born = r.repo; p.lookup = null; o.save(); o.look();
    }, function (err) {
      p.making = false; if (other()) return;
      if (err && err.status === 401) { forget(state); p.expired = true; o.save(); o.paint(); return; } // somebody else may sign in now: the button is pressed again
      p.ask = 0; p.waiting = false; var code = err && err.code;
      if (code === 'make-changed') p.lookup = null; // the right was taken back meanwhile: the page asks again and says what is missing
      else if (code === 'make-refused' || code === 'make-names') { p.byHand = true; state.problem = code === 'make-refused' ? 'project.make.refused' : 'project.name.taken'; } else state.problem = err && err.status === 429 ? 'err.busy' : 'err.network'; // whatever got lost, our server finds the project of the first click again
      if (err && err.status) o.save(); // no answer at all may be a page that is being loaded again: the click stays in the draft and the next page goes on
      o.paint(); if (p.byHand || !p.lookup) o.look();
    });
  }

  /** `send` until the copy of the template is ready (or another passing `code` is over), `ms` between two tries. */
  function whenReady(send, ms, code) {
    var n = 0, go = function () {
      return send().catch(function (err) { n += 1; if (!err || err.code !== (code || 'template-not-ready') || n >= READY_TRIES) throw err; return new Promise(function (ok) { setTimeout(ok, ms); }).then(go); });
    };
    return go();
  }

  /** The one main button and the sentence about what GitHub will ask. `h`: esc, link. `known` = our app was on GitHub before (an earlier project of this browser): the sign-in alone is enough. */
  function button(state, tr, cfg, h, v) {
    var esc = h.esc, look = state.project.lookup || {}, label = tr('project.make.button'), act = ' data-action="make-project"';
    var self = '<button type="button" class="btn quiet link-like" data-action="make-by-hand">' + esc(tr('project.make.self')) + '</button>', company = M.companyOf(state);
    var hint = function (key) { return '<p class="hint after">' + esc(tr(key)) + '</p>'; };
    var away = function (href) { return '<a class="btn main" href="' + esc(href || '#') + '"' + act + '>' + esc(label) + '</a>'; }; // our own server, in this tab: it leads to GitHub and back
    if (v === 'sign') return away(state.known ? cfg.loginUrl : cfg.startUrl) + hint('project.make.once');
    if (v === 'first') return h.link(look.installUrl, 'btn main', label, act, true) + hint('project.make.once') + (company ? self : ''); // only the owner of a company may let us in: whoever cannot wait goes the old way
    if (v === 'allow') return h.link(M.installSettingsUrl(look.installationId, company, true), 'btn main', tr('project.make.confirm'), act) + hint('project.make.allow') + self;
    if (v === 'stopped') return '';
    if (v === 'now') return '<button type="button" class="btn main"' + act + '>' + esc(label) + '</button>';
    return '<button type="button" class="btn main" disabled>' + esc(label) + '</button>' + (v === 'busy' ? '<p class="checking" role="status">' + esc(tr('project.make.busy')) + '</p>' : '');
  }
  /** Beside the button of a person who is not signed in: the page of GitHub for the first visit leads nowhere for whoever has our app already. Only a sign-in: the project is made by the button after it. */
  function have(state, tr, cfg, h) { return state.known ? '' : '<a class="btn quiet link-like" href="' + h.esc(cfg.loginUrl || '#') + '" data-action="login">' + h.esc(tr('project.make.have')) + '</a>'; }

  return { UNSEEN_LIMIT: UNSEEN_LIMIT, READY_TRIES: READY_TRIES, ASK_MS: ASK_MS, view: view, due: due, asked: asked, ask: ask, bind: bind, forget: forget, lost: lost, again: again, byHand: byHand, make: make, whenReady: whenReady, button: button, have: have };
});

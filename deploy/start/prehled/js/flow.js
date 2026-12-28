// deploy/start/prehled/js/flow.js — what the signed-in overview does (T86b5, #978): signing in, one project, reading, and three writes. No DOM: app.js draws `state` and passes on what the person does.
// Nothing is claimed that the server did not say: a sent approval is "handed over", never "in the app". The server checks the rights at every request; what the page hides is only comfort.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./api.js'));
  else root.TeamwainDeskFlow = factory(root.TeamwainDeskApi);
})(typeof self !== 'undefined' ? self : this, function (A) {
  'use strict';
  /** After these the page forgets the session and everything it has read. */
  var OUT = ['expired', 'session-kind', 'already-open', 'not-admin', 'not-invited', 'repo', 'app-not-installed'];
  var VISIT_KEY = 'teamwain.prehled.visit.';
  var REPO_RE = /^(?:[\w.-]{1,100}\/)?[\w.-]{1,100}$/;

  /** What the address carries: `#code=` / `#signin=` of the sign-in (as in wizard/js/app.js), or `#repo=` of the public overview. */
  function readHash(hash) {
    var m = /^#(?:code=([A-Za-z0-9._~-]{1,200})|signin=(denied|failed)|repo=([\w.-]{1,100}))$/.exec(String(hash || ''));
    return m ? { code: m[1] || '', refused: m[2] || '', repo: m[3] || '' } : { code: '', refused: '', repo: '' };
  }
  var nameOf = function (repo) { return String(repo || '').split('/').pop().toLowerCase(); };

  /** Changes that wait for the person, the oldest first. */
  function waiting(data) {
    return (data && data.changes || []).filter(function (c) { return c.state === 'review'; }).sort(function (a, b) { return String(a.createdAt).localeCompare(String(b.createdAt)); });
  }
  /** May this version be approved here? '' = yes, otherwise the name of the sentence that says why not. */
  function whyNot(data, d) {
    if (!data || data.canApprove !== true) return 'no-approve-step';
    if (!d || d.open !== true || !d.sha) return 'change-closed';
    if (d.tests === 'fail' || d.review === 'fail') return 'check-fail';
    return d.tests === 'pending' ? 'check-pending' : '';
  }
  /** The project asks for both; where this page does not know one of them, the project may still refuse. */
  function unknown(d) { return d.tests !== 'ok' || d.review !== 'ok'; }

  /** How long nobody looks before the next look is a new visit: loading again meanwhile must not say "nothing new". */
  var VISIT_GAP_MS = 30 * 60 * 1000;
  /** When the person was here last ('' = not known: the first time in this browser). `area` = localStorage or null; under `key` (no name in it) stay two times only: the last visit and this look. */
  function lastVisit(area, key, now) {
    var name = VISIT_KEY + key, was = null, since = '';
    try { was = JSON.parse(area.getItem(name)); } catch (e) { /* not known */ }
    if (was && !isNaN(Date.parse(was.at))) since = now - Date.parse(was.at) > VISIT_GAP_MS ? was.at : isNaN(Date.parse(was.since)) ? '' : was.since;
    try { area.setItem(name, JSON.stringify({ since: since, at: new Date(now).toISOString() })); } catch (e) { /* nothing is remembered */ }
    return since;
  }

  /** @param {{ api: object, kept: { get: Function, set: Function }, visits?: object, now?: Function, lang: string, paint: Function }} o */
  function createFlow(o) {
    var api = o.api;
    var s = { view: 'loading', why: '', lang: o.lang, login: '', project: '', repo: '', data: null, since: '', readAt: 0, details: {}, shown: 0, mode: '', confirmed: '', busy: '', msg: null, notes: {}, idea: '', sent: {}, loginUrl: api.loginUrl };
    var paint = function () { o.paint(s); };

    function keep() { o.kept.set(JSON.stringify({ login: s.login, project: s.project, repo: s.repo, notes: s.notes, idea: s.idea, sent: s.sent })); }
    function recall() {
      try {
        var k = JSON.parse(o.kept.get() || 'null');
        if (!k) return;
        ['login', 'project', 'repo', 'idea'].forEach(function (f) { if (typeof k[f] === 'string') s[f] = k[f]; });
        ['notes', 'sent'].forEach(function (f) { if (k[f] && typeof k[f] === 'object') s[f] = k[f]; });
      } catch (e) { /* a broken record is ignored */ }
    }
    /** The written text belongs to one person and one project; anybody else starts empty. */
    function owned(login, project) {
      if ((s.login && s.login !== login) || (project && s.project && nameOf(s.project) !== nameOf(project))) { s.notes = {}; s.idea = ''; s.sent = {}; }
      s.login = login;
      if (project) { s.project = project; s.repo = project; }
      keep();
    }
    function show(view, why) { s.view = view; s.why = why || ''; s.busy = ''; paint(); }
    function drop() { s.data = null; s.since = ''; s.details = {}; s.shown = 0; s.mode = ''; s.confirmed = ''; s.msg = null; }
    /** Signed out: nothing that was read stays. The sign-in is offered only when the server really has the overview on. */
    function signedOut(why) {
      api.forget(); drop();
      return api.isOn().then(function (on) { show(on ? 'signin' : 'off', on ? why : ''); }, function () { show('down'); });
    }
    /** An answer that changes the whole page -> true. */
    function wholePage(k) {
      if (OUT.indexOf(k) >= 0) return signedOut(k).then(function () { return true; });
      if (k === 'off') { drop(); show('off'); return Promise.resolve(true); }
      if (k === 'no-project') { drop(); show('pick'); return Promise.resolve(true); }
      return Promise.resolve(false);
    }

    function openProject() {
      s.busy = 'open'; paint();
      return api.open(s.repo).then(function (r) { owned(s.login, r.project); return load(); }, function (e) {
        var k = A.problemOf(e);
        if (['repo', 'not-admin', 'app-not-installed', 'rate-limited', 'other'].indexOf(k) >= 0) { show('pick', k); return null; } // the sign-in holds, only this project cannot be opened
        return wholePage(k).then(function (done) { if (!done) show('down'); });
      });
    }

    /** What the page says about the last step. `n` = the change it is about: render.js never shows it at another one, so its title and address go along. */
    function tell(at, key, kind, n, url) {
      var c = n && s.data ? s.data.changes.filter(function (x) { return x.number === n; })[0] : null, old = s.msg && s.msg.n === n ? s.msg : {};
      s.msg = { at: at, key: key, kind: kind, n: n || 0, title: c ? c.title : old.title || '', url: url || (c ? c.url : old.url) };
    }
    function detail(n) {
      s.shown = n;
      paint();
      if (!n) return Promise.resolve();
      var read = s.data; // an answer that comes after a sign-out or a newer reading is thrown away
      return api.change(n).then(function (d) {
        if (s.data !== read) return;
        s.details[n] = d;
        if (!s.busy && s.mode === 'confirm' && s.shown === n && s.confirmed !== d.sha) { s.mode = ''; s.confirmed = ''; tell('change', 'why.change-moved', 'bad', n); } // the question was about another version; once the answer is on its way, only the server says whether it was taken
        paint();
      }, function (e) {
        if (s.data !== read) return null;
        var k = A.problemOf(e);
        return wholePage(k).then(function (done) { if (!done) { s.details[n] = { problem: k }; paint(); } });
      });
    }
    function load() {
      s.busy = 'load'; paint();
      return api.overview().then(function (d) {
        var list = waiting(d);
        var still = list.some(function (c) { return c.number === s.shown; });
        if (!still && s.mode === 'confirm') tell('page', 'why.change-gone', 'bad', s.shown); // the question leaves the screen; the title is still in the old reading
        s.readAt = (o.now || Date.now)();
        s.since = d.visitKey ? lastVisit(o.visits, d.visitKey, s.readAt) : '';
        s.data = d; s.busy = ''; s.view = 'desk'; s.why = '';
        if (still) return detail(s.shown);
        var next = list.filter(function (c) { return s.notes[c.number]; })[0] || list[0]; // the one with an unfinished note first
        s.mode = next && s.notes[next.number] ? 'note' : ''; s.confirmed = '';
        return detail(next ? next.number : 0);
      }, function (e) {
        var k = A.problemOf(e);
        s.busy = '';
        return wholePage(k).then(function (done) {
          if (done) return;
          if (!s.data) { show('down', k === 'down' ? '' : k); return; }
          s.msg = { at: 'page', key: 'why.' + k, kind: 'bad' }; paint(); // what is on the screen stays
        });
      });
    }

    function enter(why) {
      show('loading');
      if (!api.hasSession()) return signedOut(why);
      return api.isOn().then(function (on) { return on ? api.me() : 'off'; }).then(function (me) {
        if (me === 'off') return show('off');
        if (!me) return signedOut('expired');
        var wanted = s.repo;
        if (me.project && wanted && nameOf(wanted) !== nameOf(me.project)) return api.logout().then(function () { return signedOut('already-open'); });
        owned(me.login, me.project);
        return me.project ? load() : wanted ? openProject() : show('pick');
      }, function (e) { return A.problemOf(e) === 'expired' ? signedOut('expired') : show('down'); });
    }
    function start(hash) {
      recall();
      if (hash.repo) { s.repo = hash.repo; keep(); }
      if (!hash.code) return enter(hash.refused);
      show('loading');
      return api.exchangeCode(hash.code).then(function () { return enter(''); }, function (e) { return e && e.status ? signedOut('failed') : show('down'); });
    }

    /** One write. The page says at once what it does; `done(answer)` names the sentence of a success. */
    function send(what, body, at, done) {
      var n = body.number;
      s.busy = what; tell(at, 'send.' + what, 'wait', n); paint();
      body.lang = s.lang;
      return api[what](body).then(function (r) {
        s.busy = ''; s.mode = ''; s.confirmed = '';
        tell(at, done(r || {}), r && r.counts === false ? 'bad' : 'ok', n, r && r.url);
        keep();
        return n ? load() : paint();
      }, function (e) {
        var k = A.problemOf(e, true);
        s.busy = ''; s.confirmed = '';
        if (s.mode === 'confirm') s.mode = '';
        return wholePage(k).then(function (gone) {
          if (gone) return null;
          tell(at, 'why.' + k, 'bad', n);
          if (k === 'no-approve-step') s.data.canApprove = false;
          if (['change', 'change-closed', 'change-moved'].indexOf(k) < 0) { paint(); return null; }
          s.msg.at = k === 'change-moved' ? at : 'page'; // a closed change leaves the screen
          delete s.details[n]; // the version the person saw is not the current one
          return load().then(function () { // the new version need not wait for the person: then it is not on the screen and there is nothing to decide
            if (k !== 'change-moved' || !s.data || !s.msg || s.busy) return; // no sentence or a new step = the person went on meanwhile
            var now = s.details[n];
            if (s.shown !== n) { if (s.msg && s.msg.n === n) { s.msg.key = 'why.change-away'; paint(); } return; }
            if (now && !now.problem) return;
            if (!now) s.details[n] = { problem: s.msg.key.slice(4) }; // not even the list was read: its reason goes to the card
            tell(at, 'why.change-unread', 'bad', n); paint(); // "it is on the screen" would not be true
          });
        });
      });
    }

    var acts = {
      retry: function () { return enter(''); },
      reload: function () { s.msg = null; s.details = {}; return load(); },
      logout: function () { o.kept.set(null); s.notes = {}; s.idea = ''; s.sent = {}; s.repo = ''; s.project = ''; s.login = ''; return api.logout().then(function (ended) { return signedOut(ended ? 'bye' : 'bye-unsure'); }); },
      open: function () {
        s.repo = s.repo.trim();
        if (!REPO_RE.test(s.repo)) { show('pick', 'repo-name'); return null; }
        keep();
        return openProject();
      },
      show: function (n) { s.msg = null; s.mode = s.notes[n] ? 'note' : ''; s.confirmed = ''; return detail(n); },
      note: function () { s.mode = s.mode === 'note' ? '' : 'note'; s.confirmed = ''; s.msg = null; paint(); },
      cancel: function () { s.mode = ''; s.confirmed = ''; paint(); },
      again: function () { delete s.sent[s.shown]; s.msg = null; keep(); paint(); },
      approve: function () { var d = s.details[s.shown]; if (whyNot(s.data, d)) return null; s.mode = 'confirm'; s.confirmed = d.sha; s.msg = null; paint(); return null; },
      'approve-yes': function () {
        var d = s.details[s.shown], n = s.shown;
        if (s.mode !== 'confirm' || !d || s.confirmed !== d.sha || whyNot(s.data, d)) return null; // only the version the person was asked about
        return send('approve', { number: n, sha: d.sha }, 'change', function (r) {
          if (r.counts !== true) return 'done.approve-weak';
          s.sent[n] = { sha: d.sha, what: 'approve' };
          return 'done.approve';
        });
      },
      'note-send': function () {
        var d = s.details[s.shown], n = s.shown, text = String(s.notes[n] || '').trim();
        if (!d || !d.sha) return null;
        if (!text) { tell('change', 'why.note', 'bad', n); paint(); return null; }
        return send('giveBack', { number: n, sha: d.sha, note: text }, 'change', function () { delete s.notes[n]; s.sent[n] = { sha: d.sha, what: 'giveBack' }; return 'done.giveBack'; });
      },
      'idea-send': function () {
        var text = s.idea.trim();
        if (!text) { s.msg = { at: 'idea', key: 'why.text', kind: 'bad' }; paint(); return null; }
        return send('idea', { text: text }, 'idea', function () { s.idea = ''; return 'done.idea'; });
      },
    };
    return {
      state: s, start: start,
      act: function (name, n) { return s.busy || !Object.prototype.hasOwnProperty.call(acts, name) ? Promise.resolve() : Promise.resolve(acts[name](n)); },
      type: function (field, value) { if (field === 'note') s.notes[s.shown] = value; else if (field === 'idea') s.idea = value; else if (field === 'repo') s.repo = value; keep(); },
      setLang: function (lang) { s.lang = lang; paint(); },
    };
  }
  return { createFlow: createFlow, readHash: readHash, waiting: waiting, whyNot: whyNot, unknown: unknown, lastVisit: lastVisit, VISIT_KEY: VISIT_KEY, OUT: OUT };
});

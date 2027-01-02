// wizard/js/invite.js — the way in by an invitation (T92p, #1044): what came behind `#` from teamwain.app/start, and who is let in.
// The FIRST script of the page: it takes the code and the idea out of the address before anything else is loaded and keeps them in the memory of this tab, so they survive the sign-in on GitHub. The code goes only to POST /api/invite.
// The server decides about everything (worker/src/invites.mjs). A server that says nothing about invitations = no gate.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) { module.exports = factory(); return; }
  root.WizardInvite = factory();
  root.WizardInvite.take(root);
  root.addEventListener('hashchange', function () { if (root.WizardInvite.take(root)) root.location.reload(); }); // another invitation opened over the open wizard
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var ARRIVAL_KEY = 'teamwain.wizard.arrival';
  var CODE_MAX = 100, IDEA_MAX = 600; // a longer code is not one of ours, the server refuses the rest of it too
  var held = {}; // { i, idea } when the storage of the tab is blocked

  function read(win) {
    try { return JSON.parse(win.sessionStorage.getItem(ARRIVAL_KEY) || 'null') || {}; } catch (e) { return held; }
  }
  function write(win, data) {
    held = data;
    try { if (data.i || data.idea) win.sessionStorage.setItem(ARRIVAL_KEY, JSON.stringify(data)); else win.sessionStorage.removeItem(ARRIVAL_KEY); } catch (e) { /* this page only */ }
  }
  /** `#i=<code>&idea=<text>` -> the memory of the tab, and a clean address. true = something came. Any other fragment (the return from GitHub) is left alone. */
  function take(win) {
    var given = new URLSearchParams(String(win.location.hash || '').slice(1));
    if (!given.has('i') && !given.has('idea')) return false;
    win.history.replaceState(null, '', win.location.pathname + win.location.search);
    var now = read(win);
    write(win, { i: (given.get('i') || '').slice(0, CODE_MAX) || now.i, idea: (given.get('idea') || '').slice(0, IDEA_MAX) || now.idea, fresh: true }); // fresh: until the page has read it, also over a reload (leave.js)
    return true;
  }
  function forget(win, key) { var d = Object.assign({}, read(win)); delete d[key]; delete d.fresh; write(win, d); }

  /** The start of the page: the idea becomes the description (never over what the person wrote here). true = the draft changed. */
  function begin(state, win, setDescription) {
    var d = read(win);
    if (!d.i && !d.idea) return false;
    if (typeof d.idea === 'string' && !state.build.description) setDescription(state, d.idea);
    forget(win, 'idea');
    return true;
  }

  /**
   * Who is signed in and whether they may go on: null (nobody) | { login, uid } (+ companies: true, T288) | { login, uid, gate }; `uid` = the number of the account, which a new name does not change. `gate`: only = no invitation, bad = the link does not work any more, down = it cannot be checked now.
   * Everything but a clear yes of the server stays closed. The code is forgotten once the server has said yes or no to it; after a failure it stays for another try.
   */
  function admit(api, win) {
    var as = function (me, gate) { return Object.assign({ login: me.login }, me.uid > 0 ? { uid: me.uid } : null, me.companies === true ? { companies: true } : null, gate ? { gate: gate } : null); };
    return api.me().then(function (me) {
      if (!me) return null;
      if (!('invited' in me)) { forget(win, 'i'); return as(me); }
      if (me.invited === true) { forget(win, 'i'); return as(me); }
      var code = read(win).i;
      if (!code) return as(me, 'only');
      return api.invite(code).then(function (r) {
        if (!r || r.invited !== true) return as(me, 'down');
        forget(win, 'i');
        return as(me);
      }, function (err) {
        if (err && err.status === 401) return null;
        if (!err || (err.code !== 'invite-invalid' && err.code !== 'code')) return as(me, 'down');
        forget(win, 'i');
        return as(me, 'bad');
      });
    }, function (err) {
      if (err && err.code === 'invites-unavailable') return { login: '', gate: 'down' };
      throw err;
    });
  }

  /** The website in the language of the wizard, at the form of the waiting list. It names nothing about the person. */
  function waitlistUrl(siteUrl, lang) { return String(siteUrl || '').replace(/\/+$/, '') + (lang === 'en' ? '/' : '/' + lang + '/') + '#waitlist'; }

  /** The screen instead of the wizard. `o`: esc, tr, link(url, cls, text), siteUrl, email, lang. */
  function gate(state, o) {
    var esc = o.esc, tr = o.tr;
    var who = state.gateLogin ? '<p class="signed">' + esc(tr('gate.account', { login: state.gateLogin })) + '</p><button type="button" class="btn" data-action="other-account">' + esc(tr('gate.other')) + '</button>' : ''; // T92v: the invitation may belong to another account of the same person
    if (state.gate === 'down') return '<section class="card failure" role="alert"><p>' + esc(tr('gate.down')) + '</p><button type="button" class="btn main" data-action="retry-gate">' + esc(tr('project.check.retry')) + '</button></section>' + who;
    if (state.gate === 'bad') {
      var mail = '<a href="mailto:' + esc(o.email) + '">' + esc(o.email) + '</a>';
      return '<h2>' + esc(tr('gate.badTitle')) + '</h2><p class="lead" role="alert">' + esc(tr('gate.badText')).split('{email}').join(mail) + '</p>' + who;
    }
    return '<h2>' + esc(tr('gate.title')) + '</h2><p class="lead">' + esc(tr('gate.lead')) + '</p>' + o.link(waitlistUrl(o.siteUrl, o.lang), 'btn main', tr('gate.cta')) + who;
  }

  /** true = the AI is proven connected (an older project has no step `ai`: then everything has to be done). */
  function connected(steps) {
    steps = steps || [];
    var ai = steps.filter(function (s) { return s.id === 'ai'; });
    return steps.length > 0 && (ai.length ? ai : steps).every(function (s) { return s.state === 'done'; });
  }
  return { ARRIVAL_KEY: ARRIVAL_KEY, take: take, read: read, begin: begin, admit: admit, gate: gate, waitlistUrl: waitlistUrl, connected: connected };
});

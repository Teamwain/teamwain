// wizard/js/invite.js — the way in by an invitation (T92p, #1044): what came behind `#` from teamwain.app/start, who is let in, and the four steps of an invited person.
// The FIRST script of the page: it takes the code and the idea out of the address before anything else is loaded and keeps them in the memory of this tab, so they survive the sign-in on GitHub. The code goes only to POST /api/invite.
// The server decides about everything (worker/src/invites.mjs). A server that says nothing about invitations = the wizard as it always was: no gate and the older texts.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) { module.exports = factory(); return; }
  root.WizardInvite = factory();
  root.WizardInvite.take(root);
  root.addEventListener('hashchange', function () { if (root.WizardInvite.take(root)) root.location.reload(); }); // another invitation opened over the open wizard
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var ARRIVAL_KEY = 'teamwain.wizard.arrival';
  var CODE_MAX = 100, IDEA_MAX = 300; // a longer code is not one of ours, the server refuses the rest of it too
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
    write(win, { i: (given.get('i') || '').slice(0, CODE_MAX) || now.i, idea: (given.get('idea') || '').slice(0, IDEA_MAX) || now.idea });
    return true;
  }
  function forget(win, key) { var d = Object.assign({}, read(win)); delete d[key]; write(win, d); }

  /** The start of the page: the idea becomes the description (never over what the person wrote here) and the welcome screen is skipped, /start said the same. true = the draft changed. */
  function begin(state, win, setDescription) {
    var d = read(win);
    if (!d.i && !d.idea) return false;
    if (typeof d.idea === 'string' && !state.build.description) setDescription(state, d.idea);
    forget(win, 'idea');
    if (state.screen === 'intro') state.screen = 'project';
    return true;
  }

  /**
   * Who is signed in and whether they may go on: null (nobody) | { login, guided } | { login, gate }. `gate`: only = no invitation, bad = the link does not work any more, down = it cannot be checked now.
   * Everything but a clear yes of the server stays closed. The code is forgotten once the server has said yes or no to it; after a failure it stays for another try.
   */
  function admit(api, win) {
    return api.me().then(function (me) {
      if (!me) return null;
      if (!('invited' in me)) { forget(win, 'i'); return { login: me.login, guided: false }; }
      if (me.invited === true) { forget(win, 'i'); return { login: me.login, guided: true }; }
      var code = read(win).i;
      if (!code) return { login: me.login, gate: 'only' };
      return api.invite(code).then(function (r) {
        if (!r || r.invited !== true) return { login: me.login, gate: 'down' };
        forget(win, 'i');
        return { login: me.login, guided: true };
      }, function (err) {
        if (err && err.status === 401) return null;
        if (!err || (err.code !== 'invite-invalid' && err.code !== 'code')) return { login: me.login, gate: 'down' };
        forget(win, 'i');
        return { login: me.login, gate: 'bad' };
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
    var who = state.gateLogin ? '<p class="signed">' + esc(tr('gate.account', { login: state.gateLogin })) + '</p>' : '';
    if (state.gate === 'down') return '<section class="card failure" role="alert"><p>' + esc(tr('gate.down')) + '</p><button type="button" class="primary" data-action="retry-gate">' + esc(tr('project.check.retry')) + '</button></section>' + who;
    if (state.gate === 'bad') {
      var mail = '<a href="mailto:' + esc(o.email) + '">' + esc(o.email) + '</a>';
      return '<h2>' + esc(tr('gate.badTitle')) + '</h2><p class="lead" role="alert">' + esc(tr('gate.badText')).split('{email}').join(mail) + '</p>' + who;
    }
    return '<h2>' + esc(tr('gate.title')) + '</h2><p class="lead">' + esc(tr('gate.lead')) + '</p>' + o.link(waitlistUrl(o.siteUrl, o.lang), 'primary btn', tr('gate.cta')) + who;
  }

  /** The texts of an invited person over the older ones: key the screens ask for -> key that is shown. The screens, their order and their rules (#1029) are the same. */
  var TEXTS = {
    'nav.next': 'new.continue',
    'project.title': 'new.project.title', 'project.lead': 'new.project.lead', 'project.signedIn': 'gate.account', 'project.name.label': 'new.project.name',
    'project.step1.title': 'new.project.one', 'project.step1.text': 'new.project.oneText', 'project.step1.button': 'new.project.oneButton', 'project.step2.title': 'new.project.two',
    'build.title': 'new.idea.title', 'build.hint': 'new.idea.lead', 'build.file': 'new.idea.file', 'build.help': 'new.idea.help', 'build.webapp': 'new.idea.kind',
    'ai.finish.title': 'new.ai.title', 'ai.window.title': 'new.ai.when', 'ai.window.day': 'new.ai.day', 'ai.window.always': 'new.ai.always',
    'building.claude.open': 'new.ai.do.1', 'building.claude.send': 'new.ai.do.2', 'building.claude.confirm': 'new.ai.do.3', 'building.claude.back': 'new.ai.do.4', 'building.claude.button': 'new.ai.button',
    'building.ai.wish': 'new.build.wish', 'add.file': 'new.build.file',
  };
  function texts(dict) {
    var out = Object.assign({}, dict);
    Object.keys(TEXTS).forEach(function (k) { if (typeof dict[TEXTS[k]] === 'string') out[k] = dict[TEXTS[k]]; });
    return out;
  }

  /** true = the AI is proven connected (an older project has no step `ai`: then everything has to be done). */
  function connected(steps) {
    steps = steps || [];
    var ai = steps.filter(function (s) { return s.id === 'ai'; });
    return steps.length > 0 && (ai.length ? ai : steps).every(function (s) { return s.state === 'done'; });
  }
  /** Project, Idea, Connect the AI, Building: the page after the installation is still the third step until the AI is connected. */
  function steps(state, o) {
    var at = { project: 0, build: 1, ai: 2, building: connected(o.steps) ? 3 : 2 }[state.screen];
    if (at === undefined) return '';
    return '<ol class="steps">' + [1, 2, 3, 4].map(function (n, i) {
      return '<li' + (i === at ? ' aria-current="step"' : '') + '><i>' + n + '</i><span>' + o.esc(o.tr('new.steps.' + n)) + '</span></li>';
    }).join('') + '</ol>';
  }

  /** "Your turn" at the top of the one card the person has to do now. */
  function turn(state, o, now) { return state.guided && now ? '<p class="turn">' + o.esc(o.tr('new.turn')) + '</p>' : ''; }
  /** The second step of the project before the first one is done. */
  function later(state, o) { return state.guided ? '<section class="card later"><h3>' + o.esc(o.tr('project.step2.title')) + '</h3><p>' + o.esc(o.tr('new.project.twoText')) + '</p></section>' : ''; }

  /** Title, lead and list of the progress page; null = the older ones (not invited, a failure, or a file that has to come before the work starts). `o.file` = the AI waits for the file. */
  function building(state, o) {
    if (!state.guided || o.failed) return null;
    var head = function (title, lead) { return '<h2>' + o.esc(title) + '</h2><p class="lead">' + o.esc(lead) + '</p>'; };
    if (!connected(o.steps)) return { head: head(o.tr('new.ai.title'), o.tr(o.installed ? 'new.ai.lead' : 'building.lead')), list: '' };
    if (o.file) return null;
    var list = ['done', 'done', 'running', 'pending'].map(function (st, i) { return '<li class="' + st + '"><span>' + o.esc(o.tr('new.build.list.' + (i + 1))) + '</span><b>' + o.esc(o.tr('building.state.' + st)) + '</b></li>'; }).join('');
    return { head: head(o.tr('new.build.title', { name: state.project.name }), o.tr('new.build.lead')), list: list, more: '<h3>' + o.esc(o.tr('new.build.more')) + '</h3>' };
  }

  return { ARRIVAL_KEY: ARRIVAL_KEY, take: take, read: read, begin: begin, admit: admit, gate: gate, waitlistUrl: waitlistUrl, TEXTS: TEXTS, texts: texts, connected: connected, steps: steps, turn: turn, later: later, building: building };
});

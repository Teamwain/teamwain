// wizard/js/plan.js — T102b (#1214): the plan of the app on the last page: what Claude wants to build, its proposals to what is not clear yet, one "Yes, build it", or a sentence what should be different.
// The plan is a comment in the project. The browser of the person reads it and writes the answer straight on GitHub (plan-desk.js); our server gets neither. Here it is kept in the memory of this page only.
// `title`, `lead`, `card` are pure and every value is escaped (it was written by the AI from files of the person); `create` is the glue used by app.js. The same file runs in the browser (window.WizardPlan) and in the tests (CommonJS).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./model.js'));
  else root.WizardPlan = factory(root.WizardModel);
})(typeof self !== 'undefined' ? self : this, function (M) {
  'use strict';

  var EVERY_MS = 120000, MAX_LOOKS = 90, MAX_ANSWER = 300, MAX_NOTE = 500; // a page left open looks by itself for three hours, and only while somebody sees it
  /** `at`: '' = nobody has looked yet | none | question | waiting | answered | done | unsure (it cannot be told from here) | off (it cannot be read here). `busy` = asking or sending, `said` = the key of a sentence about the last press, `ref` = whose plan it is: of another project nothing is shown. */
  function fresh(ref) { return { ref: ref || '', at: '', busy: false, said: '', number: 0, url: '', plan: null, answers: [], note: '', noteOpen: false, folds: [] }; }
  function of(state) { return state.plan && state.plan.ref === M.refOf(state, state.project.name) ? state.plan : fresh(); }

  function texts(v) { return Array.isArray(v) && v.every(function (x) { return typeof x === 'string'; }); }
  function rows(v, keys) { return Array.isArray(v) && v.every(function (x) { return !!x && keys.every(function (k) { return typeof x[k] === 'string'; }); }); }
  /** Is it the shape of plan-text.js? Anything else leads to GitHub only. */
  function valid(p) {
    return !!p && typeof p.title === 'string' && texts(p.does) && rows(p.areas, ['name', 'text']) && rows(p.folds, ['title']) && p.folds.every(function (f) { return texts(f.items); })
      && texts(p.rest) && rows(p.links, ['from', 'to', 'why']) && rows(p.questions, ['text', 'example']) && (p.answers !== true || /^[0-9a-f]{8}$/.test(p.print));
  }
  function github(url) { return typeof url === 'string' && /^https:\/\/github\.com\/[\w./#-]+$/.test(url) ? url : ''; }

  /** Does the project wait for a word of the person right now? Then this is what the page is about. */
  function asks(state) { var at = of(state).at; return at === 'waiting' || at === 'question' || visits(state); }
  /** T102d (#1222): the person came through the link from the message of GitHub and the plan was not seen yet, or cannot be: the page is about nothing else. */
  /** Do we know whether everybody can read the project? A visit begins without it. */
  function knows(state) { var l = state.project.lookup; return !!l && typeof l.private === 'boolean'; }
  function visits(state) { var at = of(state).at; return state.visit === true && (!at || at === 'off'); }
  function title(state) { return visits(state) ? 'building.plan.visit' : of(state).at === 'question' || !of(state).plan ? 'building.plan.question' : 'building.plan.title'; }
  /** The sentence under the heading once the person has answered. */
  function lead(state) { return of(state).at === 'answered' ? 'building.plan.sent' : of(state).at === 'done' ? 'building.plan.done' : ''; }

  function button(o, cls, action, key, off) { return '<button type="button" class="' + cls + '" data-action="' + action + '"' + (off ? ' disabled' : '') + '>' + o.esc(o.tr('building.plan.' + key)) + '</button>'; }
  function list(o, items) { return '<ul>' + items.map(function (x) { return '<li>' + o.esc(x) + '</li>'; }).join('') + '</ul>'; }

  /** The plan as the project wrote it, in the language of the project. */
  function words(o, p, s) {
    var esc = o.esc;
    return '<h3>' + esc(p.title) + '</h3>' + (p.does.length ? list(o, p.does) : '')
      + (p.areas.length ? '<dl>' + p.areas.map(function (a) { return '<dt>' + esc(a.name) + '</dt><dd>' + esc(a.text) + '</dd>'; }).join('') + '</dl>' : '')
      + (p.links.length ? '<ul>' + p.links.map(function (l) { return '<li><b>' + esc(l.from) + ' → ' + esc(l.to) + '</b><br>' + esc(l.why) + '</li>'; }).join('') + '</ul>' : '')
      + p.folds.map(function (f, n) { return '<details class="help" id="plan-fold-' + n + '"' + (s.folds[n] ? ' open' : '') + '><summary class="link">' + esc(f.title) + '</summary>' + list(o, f.items) + '</details>'; }).join('')
      + p.rest.map(function (x) { return '<p>' + esc(x) + '</p>'; }).join('');
  }
  /** What is not clear yet: a field with the proposal of Claude in it, which holds when the person writes nothing. */
  function unclear(o, p, s) {
    var esc = o.esc; if (!p.questions.length) return '';
    return '<h4>' + esc(o.tr('building.plan.unclear')) + '</h4>' + p.questions.map(function (q, n) {
      var hint = q.example && o.tr('building.plan.proposal', { text: q.example });
      if (!p.answers) return '<p>' + esc(q.text) + (hint ? '<br><span class="hint">' + esc(hint) + '</span>' : '') + '</p>';
      return '<div class="field"><label for="plan-answer-' + n + '">' + esc(q.text) + '</label>' + (hint ? '<p class="hint" id="plan-hint-' + n + '">' + esc(hint) + '</p>' : '')
        + '<input type="text" id="plan-answer-' + n + '" data-plan-answer="' + n + '" maxlength="' + MAX_ANSWER + '" autocomplete="off"' + (hint ? ' aria-describedby="plan-hint-' + n + '"' : '') + ' value="' + esc(s.answers[n] || '') + '"></div>';
    }).join('');
  }

  /** `o`: esc, tr, link (finish.js). '' = there is nothing to say (another AI, a plan that cannot be read here, an answer already given). */
  function card(state, o) {
    var s = of(state), esc = o.esc, p = s.plan, url = github(s.url) || o.projectUrl, said = '<p class="hint" role="status">' + (s.said ? esc(o.tr(s.said === 'signin' ? 'notoken.copilot.signin' : 'building.plan.' + s.said)) : '') + '</p>';
    if (state.ai.choice !== 'claude' || state.handover !== true || s.at === 'done') return '';
    if (visits(state) && state.visitOther) return '<div class="row"><button type="button" class="primary" data-action="other-account">' + esc(o.tr('gate.other')) + '</button></div>'; // whose link it is stands above it
    if (visits(state)) return (s.at === 'off' ? '<p class="problem" role="alert">' + esc(o.tr('add.gone')) : '<p class="lead">' + esc(o.tr('building.plan.visit.text'))) + '</p><div class="row">' + button(o, 'primary', 'plan-look', 'look', s.busy) + '</div>' + said;
    if (s.at === 'question' || (s.at === 'waiting' && !p)) return '<div class="row">' + o.link(url, 'primary btn', o.tr('building.plan.open')) + '</div>';
    if (s.at === 'unsure' && s.said === 'unsure') return said + '<div class="row">' + o.link(url, 'ghost btn', o.tr('building.ai.project')) + '</div>'; // asking again would not help
    if (s.at !== 'waiting') return (s.at === 'off' ? '' : '<div class="row">' + button(o, 'ghost', 'plan-look', 'look', s.busy) + '</div>') + said;
    return '<section class="card the-plan" id="plan">' + words(o, p, s) + unclear(o, p, s) + '</section>' + said
      + '<div class="row">' + (p.answers ? button(o, 'primary', 'plan-yes', 'yes', s.busy) : o.link(url, 'primary btn', o.tr('building.plan.open'))) + '</div>'
      + (p.answers ? '<details class="help" id="plan-no"' + (s.noteOpen ? ' open' : '') + '><summary class="link">' + esc(o.tr('building.plan.no')) + '</summary><div class="field"><label for="plan-note">' + esc(o.tr('building.plan.how')) + '</label><textarea id="plan-note" rows="3" maxlength="' + MAX_NOTE + '">' + esc(s.note) + '</textarea></div>'
        + '<div class="row">' + button(o, 'ghost', 'plan-send', 'send', s.busy) + '</div></details>' : '');
  }

  /** `o`: state, api() -> { plan(ref), answerPlan(ref, body) } (plan-desk.js), ref() = the project, paint, signedIn(), signedOut(), login() = to the sign-in and back here, learn() = is the project public (a visit through the link does not know), visible(), everyMs. */
  function create(o) {
    var state = o.state, timer = null, looks = 0, turn = 0;
    state.plan = fresh();
    function set(more) { Object.assign(state.plan, more); o.paint(); }
    function stop() { if (timer) clearInterval(timer); timer = null; }
    function watch() { if (timer) return; looks = 0; timer = setInterval(function () { looks += 1; if (looks > MAX_LOOKS) stop(); else if (o.visible()) look(); }, o.everyMs || EVERY_MS); if (timer.unref) timer.unref(); }
    /** What the project says. What the person has written stays while the question is the same one, and nothing is repainted when there is nothing new. */
    function take(r, byHand) {
      var was = state.plan, p = valid(r && r.plan) ? r.plan : null, number = (r && r.number) || 0, at = (r && r.state) || 'none', same = !!p && !!was.plan && was.plan.print === p.print && was.number === number;
      var next = Object.assign(fresh(was.ref), same ? { answers: was.answers, note: was.note, noteOpen: was.noteOpen, folds: was.folds } : {}, { at: at, number: number, url: (r && r.url) || '', plan: p, said: byHand && (at === 'none' || at === 'unsure') ? at : same || (at === 'unsure' && was.at === at) || (at === 'waiting' && was.said === 'changed') ? was.said : at === 'unsure' && was.said === 'changed' ? 'unsure' : '' }); // somebody else said "yes" while this plan was open
      if (JSON.stringify(next) !== JSON.stringify(was)) { state.plan = next; o.paint(); }
      if (state.visit && !knows(state) && o.learn) o.learn(); // a public project says so before anybody writes an answer into it
      if (at === 'done') stop(); else watch(); // after an answer too: the AI may come back with a corrected plan
    }
    /** The project is asked; `byHand` = the person pressed the button (then a sign-in may come first and a failure is said). */
    function look(byHand) {
      if (!o.signedIn()) { stop(); if (byHand && byHand !== 'auto') o.login(); return Promise.resolve(); }
      var ref = o.ref(); if (state.plan.ref !== ref) state.plan = fresh(ref);
      if (state.plan.busy) return Promise.resolve();
      var mine = turn += 1, mineStill = function () { return mine === turn && ref === o.ref(); };
      if (byHand) set({ busy: true, said: '' });
      return o.api().plan(ref).then(function (r) { if (mineStill()) take(r, byHand); }, function (err) {
        if (!mineStill()) return;
        var status = err && err.status; if (status === 401) o.signedOut(); if (status === 401 || status === 404) stop();
        if (byHand || status === 401 || status === 404) set({ busy: false, at: status === 404 ? 'off' : status === 401 ? '' : state.plan.at, said: status === 401 ? (byHand === 'auto' ? 'signin' : '') : byHand ? 'failed' : '' }); // signed in a moment ago and refused again: said, not tried round and round
        if (byHand && byHand !== 'auto' && status === 401) o.login();
      });
    }
    function send(agree) {
      var s = state.plan, ref = o.ref(), p = s.plan;
      if (s.ref !== ref || s.busy || s.at !== 'waiting' || !p || !p.answers) return Promise.resolve();
      if (!agree && !s.note.trim()) { var field = document.getElementById('plan-note'); if (field) field.focus(); return Promise.resolve(); }
      turn += 1; set({ busy: true, said: '' });
      return o.api().answerPlan(ref, { number: s.number, print: p.print, agree: agree, answers: p.questions.map(function (q, n) { return s.answers[n] || ''; }), note: agree ? '' : s.note }).then(function () { set(Object.assign(fresh(ref), { at: 'answered' })); watch(); }, function (err) {
        if (err && err.status === 401) { o.signedOut(); set({ busy: false, said: 'signin' }); return null; }
        if (err && err.code === 'plan-on-github') { set({ busy: false, at: 'question' }); return null; }
        if (!err || err.code !== 'plan-changed') { set({ busy: false, said: 'failed' }); return null; }
        set({ busy: false, said: 'changed' }); return look(); // another plan came meanwhile, or somebody else has answered: what holds now is shown
      });
    }
    return {
      look: look, send: send, stop: stop,
      actions: { 'plan-look': function () { look(true); }, 'plan-yes': function () { send(true); }, 'plan-send': function () { send(false); } },
      /** What is typed and what is unfolded is kept here: a repaint loses neither. */
      attach: function (el) {
        el.addEventListener('input', function (ev) { var t = ev.target, n = t.getAttribute('data-plan-answer'); if (n !== null) state.plan.answers[Number(n)] = t.value; else if (t.id === 'plan-note') state.plan.note = t.value; });
        el.addEventListener('toggle', function (ev) { var id = String(ev.target.id), m = /^plan-fold-(\d)$/.exec(id); if (id === 'plan-no') state.plan.noteOpen = ev.target.open; else if (m) state.plan.folds[Number(m[1])] = ev.target.open; }, true);
      },
    };
  }

  return { asks: asks, visits: visits, knows: knows, title: title, lead: lead, card: card, create: create, valid: valid, fresh: fresh, EVERY_MS: EVERY_MS, MAX_LOOKS: MAX_LOOKS };
});

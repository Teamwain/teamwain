// wizard/js/plan.js — T102b (#1214): the plan of the app on the last page: what Claude wants to build, its proposals to what is not clear yet, one "Yes, build it", or a sentence what should be different.
// The plan is a comment in the project. The browser of the person reads it and writes the answer straight on GitHub (plan-desk.js); our server gets neither. Here it is kept in the memory of this page only.
// `title`, `lead`, `card` are pure and every value is escaped (it was written by the AI from files of the person); `create` is the glue used by app.js. The same file runs in the browser (window.WizardPlan) and in the tests (CommonJS).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./model.js'), require('./steps.js'), require('./plan-share.js'), require('./look.js'), require('./update.js'), require('./plan-blocks.js'));
  else root.WizardPlan = factory(root.WizardModel, root.WizardSteps, root.WizardPlanShare, root.WizardLook, root.WizardUpdate, root.WizardPlanBlocks);
})(typeof self !== 'undefined' ? self : this, function (M, ST, SH, LK, UP, PB) {
  'use strict';

  var EVERY_MS = 120000, WAKE_MS = 30000, SOON_MS = 15000, SOON_LOOKS = 20, MAX_LOOKS = 180, MAX_ANSWER = 300, MAX_NOTE = 500; // a page left open looks by itself for six hours, twice the time after which it says that nobody takes the steps (steps.js LATE_MS), and only while somebody sees it
  /** `at`: '' = nobody has looked yet | none | question | waiting | answered | done | unsure (it cannot be told from here) | off (it cannot be read here). `busy` = asking or sending, `said` = the key of a sentence about the last press (or about a sign-in that ended), `blind` = nobody could tell whether everybody can read the project, `agreed` = the answer was a "yes" to the plan (T149), `redo` = it asked for another plan (CH9), `ref` = whose plan it is: of another project nothing is shown, `steps` = how far the steps made from an agreed plan are (steps.js, T153), `want` = what should be different in a finished step (T156), `share` = what happened to the text for a colleague: '' | copied | failed (T165), `reading` = the project is being asked for the first time: until then the page says nothing about it (CH33). */
  function fresh(ref) { return { ref: ref || '', at: '', busy: false, said: '', number: 0, url: '', plan: null, answers: [], note: '', noteOpen: false, folds: [], blind: false, agreed: false, redo: false, steps: null, want: '', wantOpen: false, share: '', reading: false, blocks: null, blockNew: '' }; }
  /** The words around the text for a colleague (plan-share.js, T165). */
  var SHARE = { link: 'building.plan.share', hint: 'building.plan.share.hint', copied: 'building.plan.share.copied', failed: 'build.advisor.copyFail', label: 'building.plan.share.label', ask: 'building.plan.share.ask', questions: ['building.plan.share.ask1', 'building.plan.share.ask2', 'building.plan.share.ask3'] };
  /** Sentences of other places that say it already. */
  var ELSEWHERE = { signin: 'notoken.copilot.signin', gone: 'add.gone' };
  function sentence(said) { return !said ? '' : ELSEWHERE[said] || 'building.plan.' + said; }
  /** What our server says no to however often it is asked: the project belongs to somebody else, the person does not manage it, it is not one of ours, or our app is gone. */
  var REFUSED = ['app-not-installed', 'repo-moved', 'not-a-company', 'not-admin', 'not-from-template'];
  function isRefused(err) { return !!err && (err.status === 404 || REFUSED.indexOf(err.code) >= 0); }
  function of(state) { return state.plan && state.plan.ref === M.refOf(state, state.project.name) ? state.plan : fresh(); }

  /** Has the person written anything? It lives in this page only, and the sign-in loads the page anew. */
  function written(s) { return PB.changed(s) || s.answers.concat(s.note).some(function (x) { return !!String(x || '').trim(); }); }

  function texts(v) { return Array.isArray(v) && v.every(function (x) { return typeof x === 'string'; }); }
  function rows(v, keys) { return Array.isArray(v) && v.every(function (x) { return !!x && keys.every(function (k) { return typeof x[k] === 'string'; }); }); }
  /** Is it the shape of plan-text.js? Anything else leads to GitHub only. */
  function valid(p) {
    return !!p && typeof p.title === 'string' && texts(p.does) && rows(p.areas, ['name', 'text']) && rows(p.folds, ['title']) && p.folds.every(function (f) { return texts(f.items); })
      && texts(p.rest) && rows(p.links, ['from', 'to', 'why']) && rows(p.questions, ['text', 'example']) && (p.answers !== true || /^[0-9a-f]{8}$/.test(p.print)) && (p.look === undefined || !!LK.read(p.look));
  }
  function github(url) { return typeof url === 'string' && /^https:\/\/github\.com\/[\w./#-]+$/.test(url) ? url : ''; }

  /** CH33: nobody has read the project yet, and somebody is reading it now. */
  function reading(state) { return of(state).reading === true; }

  /** The steps of an agreed plan; not known = the page does not say that they are being built. */
  function stepsOf(state) { return of(state).steps || ST.unsure(); }
  /** How far they are, '' = no plan is agreed yet. */
  function agreedAt(state) { return of(state).at === 'done' ? stepsOf(state).at : ''; }
  /** Does the project wait for a word of the person right now? Then this is what the page is about. */
  function asks(state) { var at = of(state).at; return at === 'waiting' || at === 'question' || visits(state) || (at === 'done' && state.ai.choice === 'claude' && state.handover === true && ST.asks(stepsOf(state))); }
  /** CH24: is there something for the person to do? A step that Claude repairs is shown, but it keeps nobody from the rest of the page. */
  function needs(state) { return asks(state) && !(of(state).at === 'done' && ST.still(stepsOf(state))); }
  /** CH25: is the app being made ready for the colleagues (office.js sent the idea and it is not over)? The desk of this very project says so. */
  function moving(state) { var d = state.office, t = d && d.repo === M.ownerOf(state) + '/' + state.project.name ? d.task : null; return !!t && t.status === 'convert' && (!t.move || !t.move.over); }
  /** What the page says then instead of "all is done": 'plan' = Claude has not written the plan of that idea yet (an older idea is what we see), 'after' = its steps are over and the desk goes on, '' = the usual words are true. */
  function converting(state) {
    var s = of(state), t = moving(state) && state.office.task; if (!t || (s.at !== 'none' && !(s.at === 'done' && stepsOf(state).at === 'done'))) return '';
    return s.at === 'done' && t.move && t.move.number === s.number ? 'after' : 'plan';
  }
  /** T102d (#1222): the person came through the link from the message of GitHub and the plan was not seen yet, or cannot be: the page is about nothing else. */
  /** Do we know whether everybody can read the project? A visit begins without it. */
  function knows(state) { var l = state.project.lookup; return !!l && typeof l.private === 'boolean'; }
  function visits(state) { var at = of(state).at; return state.visit === true && (!at || at === 'off'); }
  function title(state) { return visits(state) ? 'building.plan.visit' : of(state).at === 'done' ? ST.title(stepsOf(state)) : of(state).at === 'question' || !of(state).plan ? 'building.plan.question' : 'building.plan.title'; }
  /** The sentence under the heading once the person has answered. */
  function lead(state) { return of(state).at === 'answered' ? 'building.plan.sent' : of(state).at === 'done' ? ST.lead(stepsOf(state)) : ''; }

  /** Is the "yes" of the person behind us? An answer may also be a correction, or words to a question: those are not it. */
  function agreed(state) { var s = of(state); return s.at === 'done' || (s.at === 'answered' && s.agreed === true); }
  /** Has Claude written a plan already? A question before it is none. */
  function exists(state) { var s = of(state); return s.at === 'waiting' || !!s.plan || agreed(state); }

  /** CH9: has the person asked for a change of the plan? Then Claude is reworking it, not reading the idea. */
  function redoing(state) { var s = of(state); return s.at === 'answered' && s.redo === true; }

  function button(o, cls, action, key, off) { return '<button type="button" class="' + cls + '" data-action="' + action + '"' + (off ? ' disabled' : '') + '>' + o.esc(o.tr('building.plan.' + key)) + '</button>'; }
  function list(o, items) { return '<ul>' + items.map(function (x) { return '<li>' + o.esc(x) + '</li>'; }).join('') + '</ul>'; }

  /** Can the steps be moved here? Only of a plan that takes an answer from this page. */
  function blocks(p) { return p.kind === 'plan' && p.answers === true; }
  /** The plan as the project wrote it, in the language of the project. */
  function words(o, p, s) {
    var esc = o.esc;
    return '<h3>' + esc(p.title) + '</h3>' + (!p.does.length ? '' : blocks(p) && s.said !== 'signin' ? PB.render(s, o) : list(o, blocks(p) ? PB.all(s).map(function (x) { return x.text; }) : p.does))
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

  /** Nothing can be asked or sent without a new sign-in, so that is the one main button. */
  function again(o, cls) { return '<button type="button" class="' + (cls || 'btn main') + '" data-action="plan-look">' + o.esc(o.tr('project.expired.button')) + '</button>'; }
  /** `o`: esc, tr, link (finish.js). '' = there is nothing to say (another AI, a plan that cannot be read here, an answer already given). */
  function card(state, o) {
    var s = of(state), esc = o.esc, p = s.plan, url = github(s.url) || o.projectUrl, told = s.said === 'signin' && state.hourOver && !visits(state) && (!s.at || s.at === 'none') ? 'building.plan.tap' : s.said ? sentence(s.said) : s.at === 'waiting' ? '' : s.busy ? 'building.plan.loading' : !s.at && !state.visit && (!state.login || state.sessionOver) ? 'building.plan.tap' : (!s.at || s.at === 'none') && !state.visit ? 'building.plan.soon' : '', said = '<p class="hint" role="status">' + (told ? esc(o.tr(told)) : '') + '</p>'; // T149, T157: once the sign-in is over the page cannot look by itself any more, and it says so; until then it does
    if (state.ai.choice !== 'claude' || state.handover !== true) return '';
    if (s.at === 'done' && !asks(state) && !s.said && state.sessionOver && stepsOf(state).at === 'running') return '<div class="row">' + again(o, 'btn') + '</div>'; // T156: the sign-in ended when the building began (T157), so the finished step cannot show up here by itself: this is the way to it
    if (s.at === 'done' && !asks(state)) return s.said ? said + (s.said === 'signin' ? '<div class="row">' + again(o) + '</div>' : '') : ''; // T153: what the page says is not renewed any more, so it is said
    if (s.at === 'done') return ST.card(stepsOf(state), { esc: esc, tr: o.tr, link: o.link, github: github, projectUrl: o.projectUrl, overview: o.overview || '', accept: M.installSettingsUrl(stepsOf(state).accept, M.companyOf(state), true), busy: s.busy, want: s.want, wantOpen: s.wantOpen, failed: s.said === 'failed', said: s.said ? o.tr(sentence(s.said)) : '', again: s.said === 'signin' ? again(o) : '' });
    if (visits(state) && state.visitOther) return '<div class="row"><button type="button" class="btn main" data-action="other-account">' + esc(o.tr('gate.other')) + '</button></div>'; // whose link it is stands above it
    if (visits(state)) return (s.at === 'off' ? '<p class="problem" role="alert">' + esc(o.tr(state.visitFirm ? 'err.linkOther' : 'add.gone')) + '</p>' : state.login && !state.sessionOver ? '' : '<p class="lead">' + esc(o.tr('building.plan.visit.text')) + '</p>') // who is signed in is not told to sign in
      + '<div class="row">' + button(o, 'btn main', 'plan-look', 'visit.go', s.busy) + '</div>' + (s.at === 'off' && s.said === 'gone' ? '' : said); // the same sentence stands above
    var out = s.said === 'signin'; // what is written stays on the page
    if (s.at === 'question' || (s.at === 'waiting' && !p)) return (out ? said : '') + '<div class="row">' + (out ? again(o) : '') + o.link(url, out ? 'btn' : 'btn main', o.tr('building.plan.open')) + '</div>';
    if (s.at === 'unsure' && s.said === 'unsure') return said + '<div class="row">' + (written(s) ? button(o, 'btn', 'plan-look', 'look', s.busy) : '') + o.link(url, 'btn', o.tr('building.ai.project')) + '</div>'; // asking again would not help, but T148: what is written waits for the plan, so the way back to it stays
    if (s.at !== 'waiting') return '<div class="row">' + button(o, 'btn', 'plan-look', 'look', s.busy) + '</div>' + said; // also after a no: the person may have put our app back
    return '<section class="card the-plan" id="plan">' + words(o, p, s) + unclear(o, p, s) + (p.look ? LK.card(p.look, o, p.answers) : '') + '</section>' + (p.answers && s.blind && !knows(state) ? '<p class="hint" role="note">' + esc(o.tr('building.plan.whoReads')) + '</p>' : '') + said
      + (out && p.answers ? '<p class="hint" role="note" id="plan-copy"' + (written(s) ? '' : ' hidden') + '>' + esc(o.tr('building.plan.copyFirst')) + '</p>' : '')
      + '<div class="row">' + (out ? again(o) : p.answers ? (PB.changed(s) ? button(o, 'btn main', 'plan-blocks-send', 'blocks.send', s.busy) : button(o, 'btn main', 'plan-yes', 'yes', s.busy)) : '') + (p.answers ? '' : o.link(url, out ? 'btn' : 'btn main', o.tr('building.plan.open'))) + '</div>'
      + (p.answers && !out ? SH.card(p, s.share, o, { owner: M.ownerOf(state), repo: state.project.name, print: p.print }, SHARE) : '')
      + (p.answers ? '<details class="help" id="plan-no"' + (s.noteOpen ? ' open' : '') + '><summary class="link">' + esc(o.tr('building.plan.no')) + '</summary><div class="field"><label for="plan-note">' + esc(o.tr('building.plan.how')) + '</label><textarea id="plan-note" rows="3" maxlength="' + MAX_NOTE + '">' + esc(s.note) + '</textarea></div>'
        + '<div class="row">' + button(o, 'btn', 'plan-send', 'send', s.busy || out) + '</div></details>' : '');
  }

  /** `o`: words() / project() = the words of the page / of the project, state, api() -> { plan(ref), answerPlan(ref, body) } (plan-desk.js), ref() = the project, paint, signedIn(), signedOut(), over() = the plan is agreed and nothing is waited for here (T157), login() = to the sign-in and back here, learn() = is the project public (a visit through the link does not know) -> Promise, false = it cannot be found out, visible(), everyMs. */
  function create(o) {
    var state = o.state, timer = null, soon = null, soons = 0, looks = 0, turn = 0, last = 0;
    state.plan = fresh();
    function set(more) { Object.assign(state.plan, more); o.paint(); }
    function stop() { if (timer) clearInterval(timer); if (soon) clearTimeout(soon); timer = soon = null; }
    /** T156: an approval (T202: or a wish for the trial) is on its way: the project answers within a minute or two, so the page looks sooner, for a while. */
    function hurry() { var s = state.plan.steps, p = s && ST.partOf(s); if (soon || !(s && s.at === 'done' && s.soon) && (!p || (p.state !== 'sent' && p.trial !== 'asked')) || soons >= SOON_LOOKS) return; soons += 1; soon = setTimeout(function () { soon = null; if (o.visible()) look(); }, Math.min(SOON_MS, o.everyMs || SOON_MS)); if (soon.unref) soon.unref(); }
    function watch() { if (timer) return; looks = 0; timer = setInterval(function () { looks += 1; if (looks > MAX_LOOKS) { stop(); if (state.plan.at === 'none' && !state.plan.said) set({ said: 'none' }); } else if (o.visible()) look(); }, o.everyMs || EVERY_MS); if (timer.unref) timer.unref(); }
    /** T156: the step approved here is finished in the project, so the page may say so, until another one is taken. */
    function passed(was, now) { var p = was && ST.partOf(was); return !!was && now.at === 'ready' && (!!was.passed || (!!p && p.state === 'sent' && now.list.some(function (x) { return x.number === p.step && x.state === 'done'; }))); }
    /** T215: the change is merged and GitHub still shows its step as finished, not as done (a minute or so): the page goes on saying that the approval is on its way, for as long as it looks sooner. */
    function onItsWay(was, now) { var p = was && ST.partOf(was); return !!p && p.state === 'sent' && soons < SOON_LOOKS && noPart(now, p.step); }
    /** The step is finished and its change is not to be seen; another step may be what the list is about then (steps.js groupOf). */
    function noPart(steps, number) { return !steps.part && steps.list.some(function (x) { return x.number === number && x.state === 'review'; }); }
    /** T215: a look that could not read the finished step (a short trouble at GitHub) does not take away what the person is writing about it: the press reads everything again anyway. `moved` = it did, and it is another change by now. */
    function unread(was, at, steps) { var p = was.steps && ST.partOf(was.steps); return !!p && p.state === 'ready' && !was.moved && !!was.want.trim() && (at === 'unsure' || (at === 'done' && (!steps || steps.at === 'unsure' || noPart(steps, p.step)))); }
    /** What was said about the last press stays while the same steps wait. */
    function noted(was, now) { if (passed(was, now)) return Object.assign({}, now, { passed: true }); if (onItsWay(was, now)) return Object.assign({}, now, { at: 'review', part: was.part }); return was && was.note && now.at === 'waiting' && ST.sameSteps(ST.waiting(was), ST.waiting(now)) ? Object.assign({}, now, { note: was.note, done: was.done, all: was.all }) : now; }
    /** The person is back at the page (from Claude, or the phone was asleep): what it says may be old, so it looks now, not at the next tick (T157). */
    function wake() { if (o.visible() && o.signedIn() && ['', 'off'].indexOf(state.plan.at) < 0 && (moving(state) || state.plan.update || !ST.over(state.plan.steps)) && Date.now() - last >= (o.wakeMs || Math.min(o.everyMs || EVERY_MS, WAKE_MS))) look(); }
    /** What the project says. What the person has written stays while the question is the same one, and nothing is repainted when there is nothing new. */
    function take(r, byHand) {
      var was = state.plan, p = valid(r && r.plan) ? r.plan : null, number = (r && r.number) || 0, at = (r && r.state) || 'none', same = !!p && !!was.plan && was.plan.print === p.print && was.number === number, kept = was.said === 'gone' || was.said === 'failed' || (p && was.said === was.at) ? '' : was.said; // the project has just answered: a trouble before that is over
      var steps = r && ST.valid(r.steps) ? r.steps : null; if (unread(was, at, steps)) { watch(); if (was.busy) set({ busy: false, said: byHand ? 'failed' : was.said }); return; }
      var lost = !p && !!was.plan && written(was) && (at === 'none' || at === 'unsure'); // T147: the plan is not there (yet): what is written for it waits here for the same plan, and the page says so
      var next = Object.assign(fresh(was.ref), { blind: was.blind }, same || lost ? { answers: was.answers, note: was.note, noteOpen: was.noteOpen, folds: was.folds, share: was.share, blocks: was.blocks, blockNew: was.blockNew } : {}, { at: at, agreed: at === 'answered' && !!r && r.agreed === true, redo: at === 'answered' && !!r && r.redo === true, steps: at === 'done' ? noted(was.steps, steps || ST.unsure()) : null, number: lost ? was.number : number, url: (r && r.url) || '', plan: lost ? was.plan : p, said: lost ? at : byHand && (at === 'none' || at === 'unsure') ? at : same || (at === 'unsure' && was.at === at) || (at === 'waiting' && was.said === 'changed') ? kept : at === 'unsure' && was.said === 'changed' ? 'unsure' : p && PB.changed(was) ? 'changed' : '' }, r && UP.valid(r.update) ? { update: { version: r.update.version, url: r.update.url } } : {}); // somebody else said "yes" while this plan was open
      if (next.steps && was.steps && ST.partOf(next.steps) && ST.partOf(was.steps) && next.steps.part.number === was.steps.part.number) Object.assign(next, { want: was.want, wantOpen: was.wantOpen }, was.said === 'unsent' && was.want.trim() && next.steps.part.state === 'ready' ? { said: 'unsent' } : {}); // T156: what is being written outlives a look, and so does the word that it was not sent (T215)
      if (JSON.stringify(next) !== JSON.stringify(was)) { state.plan = next; o.paint(); }
      if (state.visit && !knows(state) && o.learn) Promise.resolve(o.learn()).then(function (known) { var told = known !== true && !!r && typeof r.isPrivate === 'boolean' && state.plan.ref === was.ref; if (told) { state.project.lookup = Object.assign({}, state.project.lookup, { private: r.isPrivate }); o.paint(); return; } /* CH45: our server may not say it, GitHub did */ if (known === false && state.plan.ref === was.ref && !state.plan.blind) set({ blind: true }); }); // a public project says so before anybody writes an answer into it
      if (at === 'done' && ST.over(state.plan.steps) && !moving(state)) stop(); else { watch(); hurry(); } // after an answer too: the AI may come back with a corrected plan, and the steps go on (T153); CH25: and the plan of the app for the colleagues comes behind the finished steps, the list of GitHub may not have it yet
      if (state.plan.update) return; // the person comes back from Claude and the page has to be able to see that the update is done
      if (at === 'done' && !moving(state) && (state.plan.steps.at === 'running' || ST.over(state.plan.steps)) && o.over) o.over();
    }
    /** The sign-in is over while the plan is hidden (after a no, or it is not there): what is written is shown once more, to be copied; the next press signs in. */
    function rescue() {
      var s = state.plan; if (s.ref !== o.ref() || ['off', 'none', 'unsure'].indexOf(s.at) < 0 || !s.plan || !s.plan.answers || !written(s)) return false;
      set({ busy: false, at: 'waiting', said: 'signin' }); return true;
    }
    /** The project is asked; `byHand` = the person pressed the button (then a sign-in may come first and a failure is said). */
    function look(byHand) {
      if (!o.signedIn()) { stop(); if (byHand && byHand !== 'auto' && !rescue()) o.login(); return Promise.resolve(); }
      var ref = o.ref(); if (state.plan.ref !== ref) state.plan = fresh(ref);
      if (state.plan.busy) return Promise.resolve();
      last = Date.now(); var mine = turn += 1, mineStill = function () { return mine === turn && ref === o.ref(); };
      if (byHand || !state.plan.at) set(byHand ? { busy: true, said: '', reading: (byHand === 'auto' && !state.plan.at) } : { reading: true }); // a press has its own words on the button
      return o.api().plan(ref).then(function (r) { if (mineStill()) take(r, byHand); }, function (err) {
        if (!mineStill()) return;
        if (state.plan.reading) set({ reading: false }); // the reading failed: the page says what it knows
        var over = !!err && err.status === 401, no = isRefused(err), pressed = byHand && byHand !== 'auto'; if (over) o.signedOut(); if (over || no) stop();
        if (pressed && over && rescue()) return;
        if (byHand || over || no) set({ busy: false, at: no ? 'off' : state.plan.at, said: no ? 'gone' : !over ? 'failed' : pressed ? '' : 'signin' }); // the sign-in ended while the page was open, or was refused a moment after it began: said, not tried round and round, and the plan stays with what is written in it
        if (pressed && over) o.login();
      });
    }
    function send(agree) {
      var s = state.plan, ref = o.ref(), p = s.plan;
      if (s.ref !== ref || s.busy || s.at !== 'waiting' || !p || !p.answers) return Promise.resolve();
      var moved = blocks(p) && PB.changed(s) ? PB.note(s, o.project()) : '', said = [moved, s.note.trim()].filter(Boolean).join('. ');
      if (moved && !PB.all(s).length) { var first = document.getElementById('block-0'); if (first) first.focus(); return Promise.resolve(); } // every step was erased: there is no order to send
      if (agree && said) { set({ said: 'unsent', noteOpen: !!s.note.trim() }); return Promise.resolve(); } // T215: a yes would throw away what is written, so the person decides first
      if (!agree && !said) { var field = document.getElementById('plan-note'); if (field) field.focus(); return Promise.resolve(); }
      if (!agree && !PB.fits(said, s.answers)) { set({ said: 'long' }); return Promise.resolve(); } // the project would read only its beginning
      turn += 1; set({ busy: true, said: '' });
      return o.api().answerPlan(ref, { number: s.number, print: p.print, agree: agree, answers: p.questions.map(function (q, n) { return s.answers[n] || ''; }), note: agree ? '' : said }).then(function () { set(Object.assign(fresh(ref), { at: 'answered', agreed: agree, redo: !agree && p.kind === 'plan' })); watch(); }, function (err) {
        if (err && err.status === 401) { o.signedOut(); set({ busy: false, said: 'signin' }); return null; }
        if (isRefused(err)) { set({ busy: false, said: 'gone' }); return null; }
        if (err && err.code === 'plan-on-github') { set({ busy: false, at: 'question' }); return null; }
        if (!err || err.code !== 'plan-changed') { set({ busy: false, said: 'failed' }); return null; }
        set({ busy: false, said: 'changed' }); return look(); // another plan came meanwhile, or somebody else has answered: what holds now is shown
      });
    }
    /** T165: the text for a colleague goes to the clipboard only; when that fails, it is shown and selected, to be copied by hand. */
    function share() {
      var box = document.getElementById('plan-share-text'), ref = state.plan.ref, print = state.plan.plan && state.plan.plan.print; if (!box) return Promise.resolve();
      var said = function (how) { return function () {
        if (state.plan.ref !== ref || !state.plan.plan || state.plan.plan.print !== print) return; // another plan is here by now
        set({ share: how }); var shown = how === 'failed' && document.getElementById('plan-share-text'); if (shown) { shown.focus(); shown.select(); }
      }; };
      try { return navigator.clipboard.writeText(box.value).then(said('copied'), said('failed')); } catch (e) { said('failed')(); return Promise.resolve(); }
    }
    /** T153: the yes to all the steps on the page, only by a press; what was shown is what is let go (plan-desk.js reads it again first). */
    function release() {
      var s = state.plan, ref = o.ref(), mine = function () { return state.plan.ref === ref && ref === o.ref(); };
      if (s.ref !== ref || s.busy || s.at !== 'done' || !s.steps || s.steps.at !== 'waiting') return Promise.resolve();
      turn += 1; set({ busy: true, said: '' });
      return o.api().releaseSteps(ref, { number: s.number, shown: ST.waiting(s.steps).map(function (x) { return { number: x.number, text: x.text }; }) }).then(function (r) { if (mine()) { set({ busy: false, steps: ST.valid(r && r.steps) ? r.steps : ST.unsure() }); stop(); watch(); } }, function (err) {
        if (!mine()) return null;
        if (err && err.status === 401) { o.signedOut(); set({ busy: false, said: 'signin' }); return null; }
        if (err && err.code === 'plan-changed') { set({ busy: false }); return look(); }
        set({ busy: false, said: isRefused(err) ? 'gone' : 'failed' }); return null;
      });
    }
    /** T156: the word about a finished step, only by a press: `agree` = it goes on, else what should be different. What was shown is what is approved (plan-desk.js reads it again first). */
    function answer(agree) {
      var s = state.plan, ref = o.ref(), part = s.steps && ST.partOf(s.steps), mine = function () { return state.plan.ref === ref && ref === o.ref(); };
      if (s.ref !== ref || s.busy || s.at !== 'done' || !part || part.state !== 'ready' || (!agree && !part.back)) return Promise.resolve();
      if (agree && s.want.trim()) { set({ said: 'unsent', wantOpen: true }); return Promise.resolve(); } // T215, as with the plan
      if (!agree && !s.want.trim()) { var field = document.getElementById('change-note'); if (field) field.focus(); return Promise.resolve(); }
      turn += 1; soons = 0; set({ busy: true, said: '' });
      return o.api().answerChange(ref, { shown: part, note: agree ? '' : s.want.trim() }).then(function (r) {
        if (!mine()) return;
        var steps = Object.assign({}, state.plan.steps, { part: r.part, note: r.note || '' }), done = !r.note;
        set(Object.assign({ busy: false, steps: ST.valid(steps) ? steps : ST.unsure() }, done ? { want: '', wantOpen: false } : {})); watch(); hurry();
      }, function (err) {
        if (!mine()) return null;
        if (err && err.status === 401) { o.signedOut(); set({ busy: false, said: 'signin' }); return null; }
        if (err && err.code === 'plan-changed') { set({ busy: false, moved: true }); return look(); }
        set({ busy: false, said: isRefused(err) ? 'gone' : 'failed' }); return null;
      });
    }
    /** T202: this version should go into the trial. It approves nothing, and what is written about the change stays. */
    function attempt() {
      var s = state.plan, ref = o.ref(), part = s.steps && ST.partOf(s.steps), mine = function () { return state.plan.ref === ref && ref === o.ref(); };
      if (s.ref !== ref || s.busy || s.at !== 'done' || !part || part.state !== 'ready' || ['other', 'unsure'].indexOf(part.trial) < 0) return Promise.resolve();
      turn += 1; soons = 0; set({ busy: true, said: '' });
      return o.api().answerChange(ref, { shown: part, note: '', trial: true }).then(function (r) {
        if (!mine()) return;
        var steps = Object.assign({}, state.plan.steps, { part: r.part, note: r.note || '' });
        set({ busy: false, steps: ST.valid(steps) ? steps : ST.unsure() }); watch(); hurry();
      }, function (err) {
        if (!mine()) return null;
        if (err && err.status === 401) { o.signedOut(); set({ busy: false, said: 'signin' }); return null; }
        if (err && err.code === 'plan-changed') { set({ busy: false, moved: true }); return look(); }
        set({ busy: false, said: isRefused(err) ? 'gone' : 'failed' }); return null;
      });
    }
    var steps = PB.create({ plan: function () { return state.plan; }, paint: o.paint, tr: function (k) { return o.words()(k); }, doc: typeof document === 'undefined' ? null : document });
    return {
      look: look, send: send, answer: answer, release: release, stop: stop, wake: wake,
      actions: Object.assign({ 'plan-blocks-send': function () { send(false); } }, steps.actions, { 'plan-look': function () { look(true); }, 'plan-yes': function () { send(true); }, 'plan-send': function () { send(false); }, 'plan-share': function () { share(); }, 'steps-yes': function () { release(); }, 'change-yes': function () { answer(true); }, 'change-send': function () { answer(false); }, 'change-try': function () { attempt(); } }),
      /** What is typed and what is unfolded is kept here: a repaint loses neither. */
      attach: function (el) {
        if (el.ownerDocument) el.ownerDocument.addEventListener('visibilitychange', wake);
        steps.attach(el);
        el.addEventListener('input', function (ev) { var t = ev.target, n = t.getAttribute('data-plan-answer'); if (n !== null) state.plan.answers[Number(n)] = t.value; else if (t.id === 'plan-note') state.plan.note = t.value; else if (t.id === 'change-note') state.plan.want = t.value; var hint = t.ownerDocument && t.ownerDocument.getElementById('plan-copy'); if (hint) hint.hidden = !written(state.plan) && !state.plan.want.trim(); });
        el.addEventListener('toggle', function (ev) { var id = String(ev.target.id), m = /^plan-fold-(\d)$/.exec(id); if (id === 'plan-no') state.plan.noteOpen = ev.target.open; else if (id === 'change-no') state.plan.wantOpen = ev.target.open; else if (m) state.plan.folds[Number(m[1])] = ev.target.open; }, true);
      },
    };
  }

  return { written: written, reading: reading, asks: asks, moving: moving, converting: converting, needs: needs, agreed: agreed, exists: exists, redoing: redoing, stepsOf: stepsOf, agreedAt: agreedAt, visits: visits, knows: knows, title: title, lead: lead, card: card, sentence: sentence, create: create, valid: valid, fresh: fresh, SHARE: SHARE, EVERY_MS: EVERY_MS, MAX_LOOKS: MAX_LOOKS };
});

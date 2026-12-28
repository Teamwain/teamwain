// wizard/js/help.js — "Something isn't working?" (T136, #1292): beside the main path of every step. The AI the person already has answers from our own answers (core/support/answers.json), so it costs us nothing. Behind `askForHelp` of config.json: off = nothing here is shown or loaded.
// The message is made ONLY of the four facts of `factsOf` (the number of the step, the code of the message on the page, the language, the kind of browser): no idea, name, account, address or text of a file can get into it, because `message` is never given the state. Three more only choose the answers: `byHand` (the person makes the project themselves), `back` (they came back to one they have), `ready` (it is installed).
// Who has no Claude opens the same message in ChatGPT, copies it for any other AI, or reads the same answers right on the page. Nothing is sent by this page and nothing is stored.
// `factsOf`, `pick`, `compose` and `panel` are pure; `paint` is the glue used by app.js. The same file runs in the browser (window.WizardHelp) and in the tests (CommonJS).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./model.js'), require('./langs.js'), require('./invite.js'), require('./ideas.js'), require('./project.js'), require('./plan.js'));
  else root.WizardHelp = factory(root.WizardModel, root.WizardLangs, root.WizardInvite, root.WizardIdeas, root.WizardProject, root.WizardPlan);
})(typeof self !== 'undefined' ? self : this, function (M, L, IV, ID, PR, PL) {
  'use strict';

  var ANSWERS_URL = 'support/answers.json', MAX_ANSWERS = 6;
  /** The messages of the wizard that have an answer, by the key of their text. Nothing else is ever passed on as a code. */
  var CODES = ['build.empty', 'build.paste.err', 'build.web.bad', 'build.file.changed', 'build.file.lost', 'build.file.unticked', 'build.file.reading', 'err.field.long', 'err.field.shape', 'err.network', 'err.signin', 'err.denied', 'err.linkOther', 'err.expired', 'err.notReady', 'err.starting', 'err.noApp', 'err.repo', 'err.busy', 'err.idea', 'err.otherAi',
    'project.make.refused', 'project.name.taken', 'project.name.rule', 'project.check.failed', 'project.expired.title', 'building.trouble.check', 'building.trouble.stopped', 'building.trouble.slow', 'building.failed.title', 'building.ai.slow', 'building.ai.expired', 'building.plan.failed', 'building.plan.unsure', 'building.plan.changed',
    'add.signin', 'add.gone', 'add.public.title', 'handover.error', 'handover.error.app', 'handover.error.signin', 'handover.error.unsure', 'handover.error.public', 'notoken.copilot.signin'];

  function steps(state) { return M.visibleSteps((state.progress && state.progress.steps) || []); }
  /** 1 = the idea, 2 = the project, 3 = connecting the AI, 4 = a finished project (also adding a file or a wish to it). */
  function stepOf(state) {
    if (M.ADD_SCREENS.indexOf(state.screen) >= 0) return 4;
    if (state.screen === 'build') return 1;
    if (state.screen === 'project') return 2;
    return state.screen === 'building' && IV.connected(steps(state)) ? 4 : 3;
  }

  function buildCode(state) {
    var e = state.errors || {}, f = state.first || {};
    if (e.description) return e.description === 'empty' ? 'build.empty' : 'err.field.' + e.description;
    if (state.advisorError) return 'build.paste.err';
    var busy = f.reading || f.asks, open = busy || f.picked; // as `warning` and `step` of first-file.js: about a file that is open the page says something only after a press
    if (f.warned && (open || f.stale)) return busy ? 'build.file.reading' : f.stale ? 'build.file.changed' : 'build.file.unticked';
    if (String(state.web || '').trim() && !ID.webOf(state.web)) return 'build.web.bad';
    return open ? '' : f.stale ? 'build.file.changed' : state.hasFile && !f.text ? 'build.file.lost' : '';
  }
  function projectCode(state) {
    var p = state.project;
    if (p.expired) return 'project.expired.title';
    if (p.failures >= M.LOOKUP_FAIL_LIMIT) return 'project.check.failed';
    return PR.isTaken(p.lookup || {}) ? 'project.name.taken' : state.errors && state.errors.repoName ? 'project.name.rule' : '';
  }
  /** The browser may still have an older plan.js, which has no `sentence`. */
  function planCode(said) { return PL.sentence ? PL.sentence(said) : said === 'signin' ? 'notoken.copilot.signin' : said ? 'building.plan.' + said : ''; }
  function installed(state) { return steps(state).some(function (s) { return s.id === 'install' && s.state === 'done'; }); }
  function buildingCode(state) {
    var all = steps(state), f = state.first || {}, ready = installed(state);
    if (f.text && M.withFile(state) && (state.sessionOver || state.aiExpired) && !all.some(function (s) { return s.state === 'failed'; })) return 'add.signin'; // as `send` of first-file.js: the text waits and only a new sign-in moves it
    if (f.text && f.now === 'public') return 'add.public.title';
    if (f.text && f.now === 'failed') return f.problem;
    if (IV.connected(all)) return planCode(state.plan && state.plan.said) || (state.plan && state.plan.at === 'off' && PL.visits(state) ? 'add.gone' : ''); // a visit keeps that sentence as long as the project is not found
    if (all.some(function (s) { return s.state === 'failed'; })) return 'building.failed.title';
    var claude = ready && state.ai.choice === 'claude'; // finish.js: another AI has the list of the installation all the time
    if (state.aiExpired) return claude && !f.text ? 'building.ai.expired' : 'add.signin';
    if (state.checkHelp || !state.aiSlow) return state.checkHelp ? 'building.trouble.' + state.checkHelp : '';
    return !claude ? 'building.trouble.slow' : !f.text && state.claudeOpened === state.project.name ? 'building.ai.slow' : ''; // before Claude was opened the page says nothing about waiting for it
  }
  var ADD_CODE = { signin: 'add.signin', 'public': 'add.public.title', failed: 'err.network', gone: 'add.gone' };
  /** The message the person sees, '' = none we know. The line of a problem stands above everything else on the page. */
  function codeOf(state) {
    var code = state.problem || (state.screen === 'build' ? buildCode(state) : state.screen === 'project' ? projectCode(state) : state.screen === 'building' ? buildingCode(state) : ADD_CODE[state.addView] || state.addProblem);
    return CODES.indexOf(code) >= 0 ? code : '';
  }

  /** The name and the size of the browser from fixed words; the text it says about itself is never passed on. */
  var BROWSERS = [[/Edg(?:e|A|iOS)?\//, 'Edge'], [/OPR\/|Opera/, 'Opera'], [/SamsungBrowser\//, 'Samsung Internet'], [/Firefox\/|FxiOS\//, 'Firefox'], [/Chrome\/|CriOS\//, 'Chrome'], [/Safari\//, 'Safari']];
  function browserOf(agent) {
    var ua = String(agent || ''), hit = BROWSERS.filter(function (b) { return b[0].test(ua); })[0];
    return (hit ? hit[1] : 'other') + ', ' + (/Mobi|Android|iPhone|iPad/.test(ua) ? 'phone' : 'computer');
  }

  /** Everything the message may know, and what it never says: `byHand`, `back`, `ready`. */
  function factsOf(state, agent) { return { step: stepOf(state), code: codeOf(state), byHand: state.screen === 'project' && state.project.byHand === true, back: state.returning === true, ready: installed(state), lang: L.LANGS.indexOf(state.lang) >= 0 ? state.lang : 'en', browser: browserOf(agent) }; }

  /** The answers for this place: first the ones about the message on the page, then the one for who makes the project by hand, then the ones about the step. `not` = the messages beside which an answer does not hold; `byHand`, `back` or `ready` with `false` = it never holds for that person. */
  function pick(answers, facts) {
    var all = (answers || []).filter(function (a) { return !['byHand', 'back', 'ready'].some(function (k) { return !!facts[k] && a[k] === false; }); }), about = all.filter(function (a) { return !!facts.code && a.codes.indexOf(facts.code) >= 0; });
    var hand = all.filter(function (a) { return !!facts.byHand && a.byHand === true && about.indexOf(a) < 0; }), first = about.concat(hand);
    return first.concat(all.filter(function (a) { return first.indexOf(a) < 0 && a.steps.indexOf(facts.step) >= 0 && (a.not || []).indexOf(facts.code) < 0; })).slice(0, MAX_ANSWERS);
  }

  /** The message in the language of the person; our answers in it are English, the AI says them in the language of the message. The marks that only hold a line of the page together do not belong into it. */
  function message(facts, picked, tr, email) {
    var fill = { step: facts.step, code: facts.code || '-', lang: L.LANG_NAMES[facts.lang] + ' (' + facts.lang + ')', browser: facts.browser, email: email, answers: picked.map(function (a) { return '- ' + a.text; }).join('\n') || '-' };
    return tr('help.message').replace(/[\u00a0\u202f]/g, ' ').replace(/\{(step|code|lang|browser|email|answers)\}/g, function (m, k) { return String(fill[k]); });
  }
  /** `{ picked, text, links }`: when the message is too long for a link, whole answers are left out from the end, never the instructions. */
  function compose(facts, answers, tr, cfg) {
    var picked = pick(answers, facts), text, links;
    for (;;) {
      text = message(facts, picked, tr, cfg.contactEmail); links = ID.links(cfg, text);
      if ((links.claude && links.chatgpt) || !picked.length) return { picked: picked, text: text, links: links };
      picked = picked.slice(0, -1);
    }
  }

  /** Our own link, not the one of render.js: the browser may still have an older render.js from yesterday. */
  function outside(id, url, label, esc) { var safe = M.safeUrl(url, M.LIMITS.claudeUrl); return safe ? '<a class="ghost btn" id="' + id + '" href="' + esc(safe) + '" target="_blank" rel="noopener noreferrer">' + esc(label) + '</a>' : ''; }
  /** An answer the catalog of this page does not have (an older one) is left out: never its key. `h`: esc (render.js); `ui`: open, note (the key of a sentence about the copying), look = the message is unfolded. */
  function panel(facts, answers, tr, cfg, h, ui) {
    var esc = h.esc, open = '<button type="button" class="quiet link-like" id="ask-help" data-help="toggle" aria-expanded="' + (ui.open ? 'true' : 'false') + '"' + (ui.open ? ' aria-controls="ask-help-box"' : '') + '>' + esc(tr('help.open')) + '</button>';
    if (!ui.open) return open;
    var c = compose(facts, answers, tr, cfg), link = function (ai, key) { return outside('ask-help-' + ai, c.links[ai], tr(key), esc); }, said = c.picked.map(function (a) { return 'help.answer.' + a.id; }).filter(function (key) { return tr(key) !== key; });
    return open + '<section class="card soft" id="ask-help-box"><p>' + esc(tr('help.lead')) + '</p><div class="row">' + link('claude', 'build.advisor.claude') + link('chatgpt', 'build.advisor.chatgpt')
      + '<button type="button" class="ghost" id="ask-help-copy" data-help="copy">' + esc(tr('build.advisor.copy')) + '</button></div><p class="hint" role="status">' + (ui.note ? esc(tr(ui.note)) : '') + '</p>'
      + '<details class="help" id="ask-help-look"' + (ui.look ? ' open' : '') + '><summary class="link">' + esc(tr('help.look')) + '</summary><label for="ask-help-message">' + esc(tr('build.advisor.messageLabel')) + '</label><textarea id="ask-help-message" class="notoken-text" readonly rows="9">' + esc(c.text) + '</textarea></details>'
      + (said.length ? '<h3>' + esc(tr('help.answers')) + '</h3><ul>' + said.map(function (key) { return '<li>' + esc(tr(key)) + '</li>'; }).join('') + '</ul>' : '')
      + '<p class="hint">' + esc(tr('help.contact', { email: cfg.contactEmail })) + '</p></section>';
  }

  /** One element for the whole life of the page: a repaint of the step puts it back as it was, with what the person unfolded. It has its own clicks (`data-help`), so the ones of app.js know nothing about it. */
  function create(doc, load) {
    var node = doc.createElement('div'), ui = { open: false, note: '', look: false }, answers = null, shown = '', last = null, seen = '';
    /** The facts are read anew every time: a field may say something without a repaint of the page (the website in the first step). */
    function draw() {
      last.facts = last.look(); var place = last.facts.step + ' ' + last.facts.code; if (place !== seen) { seen = place; ui.note = ''; }
      var html = panel(last.facts, answers, last.tr, last.cfg, last.h, ui); if (html === shown) return;
      var focused = node.contains(doc.activeElement) && doc.activeElement.id; node.innerHTML = shown = html;
      if (focused && doc.getElementById(focused)) doc.getElementById(focused).focus();
    }
    /** The answers are loaded once somebody asks, and the panel does not wait for them: without them the AI still gets the place and the address for questions. */
    function toggle() {
      ui.open = !ui.open; ui.note = ''; draw(); if (answers || !ui.open) return null;
      return load().then(function (list) { answers = list; }, function () { /* asked for again at the next opening */ }).then(draw);
    }
    function copy() {
      draw(); var text = compose(last.facts, answers, last.tr, last.cfg).text, say = function (key, bad) { return function () { ui.note = key; if (bad) ui.look = true; draw(); if (bad) { var box = doc.getElementById('ask-help-message'); if (box) { box.focus(); box.select(); } } }; };
      var failed = say('build.advisor.copyFail', true); try { return doc.defaultView.navigator.clipboard.writeText(text).then(say('build.advisor.copied'), failed); } catch (e) { return failed(); }
    }
    /** Leaving a field may show its complaint and move the page under the finger, and the click would be lost: so the field is left only once the click is here. */
    node.addEventListener('mousedown', function (ev) { if (ev.button === 0 && ev.target.closest('a, button')) ev.preventDefault(); });
    node.addEventListener('click', function (ev) {
      var el = ev.target.closest('a, button'), help = el && el.getAttribute('data-help'), now; if (!el) return;
      el.focus(); now = doc.getElementById(el.id);
      if (now && now !== el) { now.focus(); if (el.href) el.href = now.href; } // the field changed the message: the link that was pressed leads to the new one
      if (help) (help === 'copy' ? copy : toggle)();
    });
    ['input', 'change'].forEach(function (type) { doc.addEventListener(type, function (ev) { if (last && ui.open && node.isConnected && !node.contains(ev.target)) draw(); }); }); // app.js listens lower on the page, so the state knows already
    node.addEventListener('toggle', function (ev) { if (ev.target.id === 'ask-help-look') { ui.look = ev.target.open; shown = panel(last.facts, answers, last.tr, last.cfg, last.h, ui); } }, true);
    return function (host, now) { last = now; if (node.parentNode !== host) host.appendChild(node); draw(); };
  }

  function loadAnswers() { return fetch(ANSWERS_URL, { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error('answers'); return r.json(); }).then(function (d) { return d.answers; }); }
  /** After every repaint. The page of an invitation and the one GitHub leads back to for Copilot are no steps of the wizard: nothing there. Nor with an older catalog that does not know the help: only its keys would stand there. */
  var put = null;
  function paint(doc, state, cfg, tr, h) {
    var host = doc.querySelector('#app > .screen'); if (cfg.askForHelp !== true || !host || state.gate || state.copilotReturn || tr('help.message') === 'help.message') return;
    var look = function () {
      var bad = doc.getElementById('err-web'), typed = !!bad && bad.hidden; // still being typed: the page has not said it yet
      return factsOf(typed ? Object.assign({}, state, { web: '' }) : state, doc.defaultView.navigator.userAgent);
    };
    put = put || create(doc, loadAnswers); put(host, { look: look, tr: tr, cfg: cfg, h: h });
  }

  return { CODES: CODES, MAX_ANSWERS: MAX_ANSWERS, stepOf: stepOf, codeOf: codeOf, browserOf: browserOf, factsOf: factsOf, pick: pick, message: message, compose: compose, panel: panel, paint: paint };
});

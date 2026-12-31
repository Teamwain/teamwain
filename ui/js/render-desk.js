// ui/js/render-desk.js — the screens "Overview" (#desk), "Ideas", "Done" and "Settings" (T28e #471, T86a #777). Pure functions -> an HTML string, like render.js (which passes its helpers in `h`).
// No DOM, no network, no storage. Every value of status.json is escaped, a link is drawn only when it is plain https (h.link / h.safeUrl). The page changes nothing on GitHub:
// every action is a LINK to the place where the existing mechanism lives (the change page, the idea form, the control issue); copying a text is the only thing the page does.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./connections.js'));
  else root.TeamwainRenderDesk = factory(root.TeamwainConnections);
})(typeof self !== 'undefined' ? self : this, function (F) { // F = how the files belong together (T100g, #1121); the signed-in overview borrows this file without it and never draws that card
  var CHECKS = ['tests', 'review', 'look'];
  var PAUSE_LINE = '/teamwain pauza';
  var SHOWN_ACTIVITY = 5;
  var MAX_IDEA = 1000;
  var STEPS = 7;
  var AI_NAMES = ['claude', 'codex', 'copilot', 'gemini', 'own'];
  /** T98a (#973): how far a state is on the way line, plan, build, review, test, your yes, live (the step it is IN). A state without a known place has no number: only its word is said. `review` = the person may say yes now; `checking` = in review, but the data do not say that. */
  var STEP_OF = { ready: 1, running: 3, review: 6 };
  var WORDS = ['draft', 'ready', 'running', 'review', 'checking', 'blocked', 'fail'];

  function pulpit(status) { return status && status.pulpit && typeof status.pulpit === 'object' ? status.pulpit : null; }
  function approvals(status) { var p = pulpit(status); return p && Array.isArray(p.approvals) ? p.approvals.filter(function (a) { return a && typeof a.number === 'number'; }) : []; }
  /** The two proposals of a look; anything but exactly two valid links = no proposals. */
  function looks(status, h) {
    var p = pulpit(status);
    var list = p && Array.isArray(p.looks) ? p.looks.filter(function (l) { return l && h.safeUrl(l.url); }) : [];
    return list.length === 2 ? list : [];
  }
  /** T20c (#483): open rule proposals of the factory (number + link + one sentence of the cause); a bad link or a missing sentence = not drawn. */
  function ruleItems(status, h, lang) {
    var p = pulpit(status);
    return p && Array.isArray(p.rules) ? p.rules.filter(function (r) { return r && typeof r.number === 'number' && h.safeUrl(r.url) && typeof (h.pick(r.text, lang).text) === 'string'; }) : [];
  }
  /** T41g (#864): the regular jobs GitHub switched off (both the overview and the state screen draw them); a bad link = not drawn. */
  function asleepItems(status, h) { var p = pulpit(status); var a = p && p.asleep; return a && Array.isArray(a.items) ? a.items.filter(function (i) { return i && typeof i.name === 'string' && h.safeUrl(i.url); }) : []; }
  function waitingItems(status, h) { var w = status && status.waiting; return w && Array.isArray(w.items) ? w.items.filter(function (i) { return i && typeof i.number === 'number' && h.safeUrl(i.url); }) : []; }

  /** Where the idea goes: the form of the repository (its field `idea`) or a new issue (`body`), with the text of the person. Opening the address is today's way of sending: GitHub asks for the last tap. */
  function ideaHref(base, text) {
    var v = String(text == null ? '' : text).trim().slice(0, MAX_IDEA);
    return v ? base + (base.indexOf('?') >= 0 ? '&' : '?') + (base.indexOf('template=') >= 0 ? 'idea' : 'body') + '=' + encodeURIComponent(v) : base;
  }

  function copyButton(lang, h, o) {
    var T = function (k) { return h.esc(h.tr(lang, k)); };
    return '<button type="button" class="btn" data-copy="' + h.esc(o.from) + '" data-done="' + T(o.done) + '" data-empty="' + (o.empty ? T(o.empty) : '') + '" data-fail="' + T(o.fail || 'ask.copyFailed') + '">' + T(o.label) + '</button><p class="msg" role="status" data-copy-msg="' + h.esc(o.from) + '"></p>';
  }

  /** T52c (#588): the preview of a change (the page of the built app + its QR to scan with a phone). Older documents have no `previews`: nothing is drawn. */
  function previewOf(status, number) { var l = status && Array.isArray(status.previews) ? status.previews : []; return l.filter(function (p) { return p && p.number === number; })[0] || null; }
  function previewBox(pv, lang, h) {
    var url = pv && h.safeUrl(pv.url);
    return url ? '<div class="app preview">' + h.link(url, h.tr(lang, 'preview.open'), 'btn') + h.qr(pv.qrSvg, 'preview.qrAlt', 'preview.scan', lang) + '<p class="muted">' + h.esc(h.tr(lang, 'preview.data')) + '</p></div>' : '';
  }

  function checksOf(a) { return a.checks && typeof a.checks === 'object' ? a.checks : {}; }
  /** Any failed check = the page does not offer to approve. */
  function failed(a) { return CHECKS.some(function (k) { return checksOf(a)[k] === 'fail'; }); }
  /** The person may say yes now: no check failed or still runs. */
  function ready(a) { return !failed(a) && !shownChecks(a).some(function (k) { return checkState(a, k) === 'pending'; }); }
  /** "Tried and checked" only when the data say both. */
  function tried(a) { return checksOf(a).tests === 'ok' && checksOf(a).review === 'ok'; }
  function checkState(a, k) { var st = checksOf(a)[k]; return ['ok', 'fail', 'pending'].indexOf(st) >= 0 ? st : 'unknown'; }
  function shownChecks(a) { return CHECKS.filter(function (k) { return k !== 'look' || checksOf(a).look; }); }

  /** "I want it different": the note for the AI. */
  function want(a, lang, h) {
    var T = function (k) { return h.esc(h.tr(lang, k)); };
    var id = 'note-' + h.esc(a.number);
    return '<details class="want" data-keep="no-' + h.esc(a.number) + '"><summary class="btn">' + T('approve.no') + '</summary><p class="muted">' + T('approve.noHow') + '</p><label class="field"><span>' + T('approve.noteLabel') + '</span><textarea id="' + id + '" rows="3" maxlength="500" autocomplete="off"></textarea></label>' +
      copyButton(lang, h, { from: id, label: 'approve.noteCopy', done: 'approve.noteCopied', empty: 'approve.noteEmpty' }) + '</details>';
  }
  /** "For IT": the number of the change lives only here. */
  function forIt(a, lang, h) {
    var T = function (k, v) { return h.esc(h.tr(lang, k, v)); };
    var rows = shownChecks(a).map(function (k) {
      var st = checkState(a, k);
      return '<li class="check check-' + st + '">' + T('check.' + k) + ': <strong>' + T('check.' + st) + '</strong></li>';
    }).join('');
    var files = h.safeUrl(h.safeUrl(a.url) + '/files');
    return '<details data-keep="it-' + h.esc(a.number) + '"><summary>' + T('approve.it') + '</summary><p class="muted">' + T('approve.number', { n: a.number }) + '</p><ul class="checks">' + rows + '</ul>' + h.link(files, h.tr(lang, 'approve.files'), 'plain') + '</details>';
  }

  /** "Tests: still running · Second look: not known here": what is not finished is said, never left out. */
  function checkStates(a, T) { return shownChecks(a).map(function (k) { return T('check.' + k) + ': ' + T('check.' + checkState(a, k)); }).join(' · '); }

  /** T243 (#1539): "Written by Claude · Checked by Claude · Second look: ChatGPT, 5 findings, 4 were right". Only what the data say; no second look = nothing. */
  function whoLooked(a, lang, h) {
    var ai = a.ai, s = ai && ai.second;
    if (!s || typeof s.findings !== 'number' || typeof s.held !== 'number') return '';
    var t = function (k, v) { return h.tr(lang, k, v); };
    var name = function (id) { return AI_NAMES.indexOf(id) >= 0 ? t('ai.name.' + id) : ''; };
    var form = function (n) { return n === 1 ? 'one' : n >= 2 && n <= 4 ? 'few' : 'many'; }; // Czech needs all three
    var wrote = (Array.isArray(ai.wrote) ? ai.wrote : []).map(name).filter(Boolean).join(', ');
    if (!name(s.ai)) return '';
    var found = s.findings ? t('ai.found.' + form(s.findings), { n: s.findings }) + ', ' + t('ai.held.' + form(s.held), { n: s.held }) : t('ai.found.none');
    var parts = [wrote && t('ai.wrote', { ai: wrote }), name(ai.checked) && t('ai.checked', { ai: name(ai.checked) }), t(s.same ? 'ai.secondSame' : 'ai.second', { ai: name(s.ai) }) + ', ' + found];
    return '<span class="muted" data-looked>' + h.esc(parts.filter(Boolean).join(' · ')) + '</span>';
  }

  /** The big card of a change. No orange button while a check failed or still runs. */
  function approval(a, lang, h, pv) {
    var T = function (k, v) { return h.esc(h.tr(lang, k, v)); };
    var bad = failed(a), looked = whoLooked(a, lang, h);
    return '<div class="card main-card approval" id="approval-' + h.esc(a.number) + '"><div class="main-text"><h3>' + T('approve.title') + '</h3><p>' + h.esc(h.pick(a.changes, lang).text || '') + '</p>' +
      (bad ? '' : tried(a) ? '<p class="tried">' + T('approve.tried') + '</p>' : '<p class="muted">' + checkStates(a, T) + '</p>') +
      (bad ? '<p class="problem" role="alert">' + T('approve.checkFail') + '</p>' : '') + (looked ? '<p>' + looked + '</p>' : '') +
      '<div class="app ways">' + h.link(a.url, h.tr(lang, bad ? 'approve.look' : 'approve.yes'), ready(a) ? 'btn main' : 'btn') + want(a, lang, h) + '</div><p>' + T('approve.safe') + '</p>' +
      (bad ? '' : '<p class="muted">' + T('approve.yesHow') + '</p>') + forIt(a, lang, h) + '</div>' + previewBox(pv, lang, h) + '</div>';
  }

  /** A further change: a row that says the state of its checks; everything else opens under "Details". */
  function approvalRow(a, lang, h, pv, further) {
    var T = function (k) { return h.esc(h.tr(lang, k)); };
    var bad = failed(a), looked = whoLooked(a, lang, h);
    var state = bad ? '<span class="problem" role="alert">' + T('approve.checkFail') + '</span>'
      : tried(a) ? '<span class="tried">' + T('approve.tried') + '</span>'
        : '<span class="muted">' + checkStates(a, T) + '</span>';
    return '<li class="row" id="approval-' + h.esc(a.number) + '"><span class="row-text"><strong>' + T(further ? 'approve.more' : 'approve.title') + '</strong> <span class="muted">' + h.esc(h.pick(a.changes, lang).text || '') + '</span> ' + state + (looked ? '<br>' + looked : '') + '</span>' +
      h.link(a.url, h.tr(lang, bad ? 'approve.look' : 'approve.yes'), 'btn') +
      '<details class="row-more" data-keep="more-' + h.esc(a.number) + '"><summary>' + T('approve.details') + '</summary>' + previewBox(pv, lang, h) + want(a, lang, h) + forIt(a, lang, h) + '</details></li>';
  }

  /** One thing that waits, as a row or as the big card: `{ id, title, text, url, action, local, alert }`. */
  function thing(o, big, h) {
    var link = function (cls) { return o.local ? '<a class="' + cls + '" href="' + h.esc(o.local) + '">' + h.esc(o.action) + '</a>' : h.link(o.url, o.action, cls); };
    var alert = o.alert ? ' role="alert"' : '';
    if (big) return '<div class="card main-card' + (o.alert ? ' error' : '') + '" id="' + h.esc(o.id) + '"' + alert + '><h3>' + h.esc(o.title) + '</h3><p>' + h.esc(o.text) + '</p><div class="app">' + (o.buttons || link('btn main')) + '</div></div>';
    return '<li class="row" id="' + h.esc(o.id) + '"' + alert + '><span class="row-text"><strong>' + h.esc(o.title) + '</strong> <span class="muted">' + h.esc(o.text) + '</span></span>' + (o.buttons || link('btn')) + '</li>';
  }

  /** Everything that waits for the person, the most urgent first. Only what the data really say. */
  function waits(status, lang, h) {
    var t = function (k, v) { return h.tr(lang, k, v); };
    var p = pulpit(status);
    var out = [];
    var f = p && p.failure;
    if (f && h.safeUrl(f.url)) out.push({ id: 'failure', alert: true, title: t('err.failure.heading'), text: t('err.failure.what') + ' ' + t('err.failure.do'), url: f.url, action: t('err.failure.open') });
    var off = asleepItems(status, h);
    if (off.length) out.push({ id: 'desk-asleep', alert: true, title: t('err.failure.heading'), text: h.pick(p.asleep.text, lang).text || '', url: off[0].url, action: off[0].name, buttons: off.length > 1 ? off.map(function (i) { return h.link(i.url, i.name, 'btn'); }).join('') : '' });
    var asked = waitingItems(status, h), files = asked.filter(function (i) { return F && F.valid(i.connections); }); // nothing of that idea is built until the person answers
    files.forEach(function (i) { out.push({ files: i }); });
    approvals(status).forEach(function (a) { out.push({ approval: a }); });
    asked.forEach(function (i) { if (files.indexOf(i) < 0) out.push({ id: 'ask-' + i.number, title: t('wait.answer'), text: t('wait.answerText'), url: i.url, action: t('wait.answerGo') }); });
    ruleItems(status, h, lang).forEach(function (r) { out.push({ id: 'rule-' + r.number, title: t('need.rule'), text: h.pick(r.text, lang).text, url: r.url, action: t('wait.open') }); });
    var two = looks(status, h);
    if (two.length) out.push({ id: 'looks', title: t('need.look'), text: t('look.lead'), buttons: two.map(function (l, n) { return h.link(l.url, t('look.open', { n: n + 1 }), 'btn'); }).join('') });
    var steps = status && Array.isArray(status.items) ? status.items.filter(function (i) { return i && i.who === 'user' && i.state === 'todo' && !i.optional; }).length : 0;
    if (steps) out.push({ id: 'setup', title: t('wait.setup'), text: t('wait.setupText', { n: steps }), local: '#checklist', action: t('wait.setupGo') });
    var ai = status && status.ai;
    if (ai && ai.state === 'token') out.push({ id: 'ai-token', title: t('wait.code'), text: h.pick(ai.text, lang).text || '', local: '#secret', action: t('set.code.open') });
    var stall = status && status.aiStall;
    if (stall && stall.text && h.safeUrl(stall.url)) out.push({ id: 'ai-idle', title: t('wait.idle'), text: h.pick(stall.text, lang).text || '', url: stall.url, action: t('aiStall.runNow') });
    return out;
  }

  /** T263 (#1597): the lists that could not be read or may be incomplete, each with its place on GitHub. Older documents have no `unread`: nothing is drawn. */
  function unreadParts(status) { var u = status && status.unread; return ['changes', 'tasks'].filter(function (k) { return u && u[k] && (u[k].why === 'failed' || u[k].why === 'cut'); }); }
  function unread(status, lang, h) {
    var parts = unreadParts(status);
    if (!parts.length) return '';
    return '<div class="card unread" role="status">' + parts.map(function (k) {
      return '<p>' + h.esc(h.tr(lang, 'unread.' + k + '.' + status.unread[k].why)) + ' ' + h.link(status.unread[k].url, h.tr(lang, 'unread.open'), 'plain') + '</p>';
    }).join('') + '</div>';
  }
  /** The sentence of an empty list: "nothing" only when everything was read. */
  function emptyKey(status, key) { return unreadParts(status).length ? 'unread.' + key : key; }

  /** "Waiting for you": at most one big card, the others are rows. */
  function need(list, status, lang, h) {
    var T = function (k) { return h.esc(h.tr(lang, k)); };
    var first = list[0];
    var title = T(first && first.approval && ready(first.approval) ? 'need.yes' : 'need.heading');
    var changes = first && first.approval ? 1 : 0; // "another change" only when one is already shown above
    var rest = list.slice(1).map(function (o) {
      if (o.files) return F.row(o.files, lang, h);
      return o.approval ? approvalRow(o.approval, lang, h, previewOf(status, o.approval.number), changes++ > 0) : thing(o, false, h);
    }).join('');
    var body = !first ? '<p class="muted">' + T(emptyKey(status, 'need.empty')) + '</p>' : (first.approval ? approval(first.approval, lang, h, previewOf(status, first.approval.number)) : first.files ? F.card(first.files, lang, h, true) : thing(first, true, h)) + (rest ? '<ul class="rows">' + rest + '</ul>' : '');
    return '<section id="need" class="need' + (!first ? ' calm' : first.files ? ' files' : ' wait') + '" aria-label="' + title + '"><h3 class="need-h">' + title + '</h3>' + body + '</section>';
  }

  /** The big field "What should the app do next?". `primary` = the only orange button when nothing waits. */
  function idea(p, lang, h, id, primary) {
    var T = function (k) { return h.esc(h.tr(lang, k)); };
    var url = p.idea && h.safeUrl(p.idea.url);
    if (!url) return '';
    return '<div class="idea" id="' + id + '"><h3><label for="' + id + '-text">' + T('idea.heading') + '</label></h3><p class="muted">' + T('idea.text') + '</p>' +
      '<textarea class="big-field" id="' + id + '-text" data-idea rows="3" maxlength="' + MAX_IDEA + '"></textarea>' +
      '<div class="app"><a class="btn' + (primary ? ' main' : '') + '" data-idea-go="' + id + '-text" data-base="' + h.esc(url) + '" href="' + h.esc(url) + '" target="_blank" rel="noopener noreferrer">' + T('idea.open') + '</a></div></div>';
  }

  function stateSentence(status, list) {
    if (list.length) return 'home.state.waiting';
    return status.activity.some(function (a) { return a.status === 'running'; }) ? 'home.state.working' : emptyKey(status, 'home.state.calm');
  }

  /** Seven parts and a word; the word alone when the state has no known place on the way. */
  function steps(state, lang, h) {
    if (WORDS.indexOf(state) < 0) return '';
    var at = STEP_OF[state];
    var parts = '';
    for (var n = 1; at && n <= STEPS; n++) parts += '<i' + (n < at ? ' class="past"' : n === at ? ' class="at"' : '') + '></i>';
    return '<span class="way">' + (parts ? '<span class="steps" aria-hidden="true">' + parts + '</span>' : '') + '<span class="muted">' + h.esc(h.tr(lang, 'work.' + state)) + '</span></span>';
  }

  function working(status, lang, h) {
    var T = function (k) { return h.esc(h.tr(lang, k)); };
    /** What the row may really claim: "your yes" only for a change among the approvals that is ready; a returned change is not there at all. */
    var stateOf = function (a) {
      var change = a.kind === 'pr' ? approvals(status).filter(function (x) { return x.number === a.number; })[0] : null;
      if (change && failed(change)) return 'fail';
      return a.status === 'review' && !(change && ready(change)) ? 'checking' : a.status;
    };
    var SAY = { fail: 'home.act.checkFail', checking: 'home.act.checking' };
    var all = status.activity.filter(function (a) { return a.status !== 'merged'; });
    var row = function (a) { // a change that cannot be approved yet does not ask for approval here either
      var state = stateOf(a);
      if (state === a.status) return h.act(a, lang, true, steps(state, lang, h));
      var text = {};
      text[lang] = { text: h.tr(lang, SAY[state]) };
      return h.act({ kind: a.kind, number: a.number, url: a.url, status: a.status, text: text }, lang, true, steps(state, lang, h));
    };
    var rows = function (l) { return '<ul class="activity">' + l.map(row).join('') + '</ul>'; };
    var more = all.length > SHOWN_ACTIVITY ? '<details data-keep="all"><summary>' + T('home.all') + '</summary>' + rows(all.slice(SHOWN_ACTIVITY)) + '</details>' : '';
    return '<div id="happening"><h3>' + T('now.heading') + '</h3>' + (all.length ? rows(all.slice(0, SHOWN_ACTIVITY)) + more : '<p class="muted">' + T(emptyKey(status, 'now.empty')) + '</p>') + '</div>';
  }

  /** "What happened": status.json carries no events with a time, so only what it really says: merged tasks, the numbers of the last 7 days and the link to the finished changes. */
  function happened(status, lang, h) {
    var T = function (k) { return h.esc(h.tr(lang, k)); };
    var merged = status.activity.filter(function (a) { return a.status === 'merged'; }).map(function (a) { return h.act(a, lang, true); }).join('');
    var w = status.retro && status.retro.week;
    var pct = w && w.tasks > 0 ? h.share(w.pct) : null;
    var week = typeof pct === 'number' ? '<p><strong>' + T('firstpass.heading') + '</strong><br>' + h.esc(h.tr(lang, 'firstpass.line', { label: h.tr(lang, 'firstpass.days7'), pct: pct, done: h.num(w.firstPass), tasks: h.num(w.tasks) })) + '</p>' : '';
    var p = pulpit(status);
    return '<div id="happened"><h3>' + T('happened.heading') + '</h3>' + (merged ? '<ul class="activity">' + merged + '</ul>' : '') + week +
      (merged || week ? '' : '<p class="muted">' + T('happened.none') + '</p>') + (p.project ? h.link(p.project.doneUrl, h.tr(lang, 'done.open'), 'plain') : '') + '</div>';
  }

  /** T86b5 (#978): the way to the signed-in overview (deploy/start/prehled/), where the person approves without GitHub. `pulpit.signed` (its address) is not written by anything yet (core/ui/pulpit.mjs would refuse it), so until the server is switched on nobody sees the link. */
  function signed(p, lang, h) {
    var name = p.project && /^[\w.-]{1,100}$/.test(p.project.name) ? p.project.name : '';
    var url = p.signed && h.safeUrl(p.signed.url);
    return name && url ? h.link(url + '#repo=' + name, h.tr(lang, 'home.signed'), 'btn') : '';
  }

  /** The overview: name + state, what waits, then side by side the work with the idea field and what happened. */
  function desk(status, lang, h) {
    var T = function (k) { return h.esc(h.tr(lang, k)); };
    var head = '<section id="screen-desk" class="screen" data-screen="desk">';
    var p = pulpit(status);
    if (!p) return head + '<h2>' + T('tab.desk') + '</h2>' + h.none(lang, status ? 'old' : null) + '</section>';
    var list = waits(status, lang, h);
    var name = p.project && typeof p.project.name === 'string' ? p.project.name : h.tr(lang, 'app.title');
    var app = h.safeUrl(status.app && status.app.url);
    return head + '<div class="project' + (list.length ? ' waiting-you' : '') + '"><h2>' + h.esc(name) + '</h2><p class="lead"><span class="dot ' + (list.length || unreadParts(status).length ? 'warn' : 'ok') + '" aria-hidden="true"></span>' + T(stateSentence(status, list)) + '</p>' + (app ? h.link(app, h.tr(lang, 'home.open'), 'btn') : '') + signed(p, lang, h) + '</div>' + unread(status, lang, h) +
      need(list, status, lang, h) + '<div class="two"><div>' + working(status, lang, h) + idea(p, lang, h, 'idea', !list.length) + '</div>' + happened(status, lang, h) + '</div></section>';
  }

  /** The screen "Ideas": the same field, the advisor. */
  function ideas(status, lang, h) {
    var T = function (k) { return h.esc(h.tr(lang, k)); };
    var head = '<section id="screen-ideas" class="screen" data-screen="ideas"><h2>' + T('tab.ideas') + '</h2>';
    var p = pulpit(status);
    if (!p) return head + h.none(lang, status ? 'old' : null) + h.advisor(status, lang) + '</section>';
    var ask = p.ask && h.safeUrl(p.ask.url) ? p.ask : null;
    var advice = ask ? '<div class="card ask" id="ask"><h3>' + T('ask.heading') + '</h3><p>' + T('ask.text') + '</p><label class="field"><span class="muted">' + T('ask.summaryLabel') + '</span><textarea id="ask-summary" rows="4" readonly>' + h.esc(h.pick(ask.summary, lang).text || '') + '</textarea></label>' +
      copyButton(lang, h, { from: 'ask-summary', label: 'ask.copy', done: 'ask.copied' }) + '<div class="app">' + h.link(ask.url, h.tr(lang, 'ask.open'), 'btn') + '</div></div>' : '';
    return head + idea(p, lang, h, 'idea2', true) + (advice || h.advisor(status, lang)) + '</section>';
  }

  /** The screen "Done": status.json carries no list of finished things, so it only links to the place that has one. */
  function done(status, lang, h) {
    var T = function (k) { return h.esc(h.tr(lang, k)); };
    var p = pulpit(status);
    var url = p && p.project && h.safeUrl(p.project.doneUrl);
    return '<section id="screen-done" class="screen" data-screen="done"><h2>' + T('tab.done') + '</h2><p class="muted">' + T('done.none') + '</p>' + (url ? '<div class="app">' + h.link(url, h.tr(lang, 'done.open'), 'btn') + '</div>' : '') + '</section>';
  }

  function card(lang, h, id, body) {
    var T = function (k) { return h.esc(h.tr(lang, k)); };
    return '<div class="card" id="set-' + id + '"><h3>' + T('set.' + id + '.heading') + '</h3><p>' + T('set.' + id + '.text') + '</p>' + body + '</div>';
  }

  function settings(status, lang, h) {
    var T = function (k) { return h.esc(h.tr(lang, k)); };
    var head = '<section id="screen-settings" class="screen" data-screen="settings"><h2>' + T('settings.heading') + '</h2>';
    var local = function (id, hash) { return '<div class="app"><a class="btn" href="#' + hash + '">' + T('set.' + id + '.open') + '</a></div>'; };
    var pages = card(lang, h, 'steps', local('steps', 'checklist')) + card(lang, h, 'state', local('state', 'now')) + card(lang, h, 'code', local('code', 'secret'));
    var p = pulpit(status);
    if (!p) return head + pages + '</section>';
    var s = p.settings || {};
    var open = function (id, url) { return '<div class="app">' + h.link(url, h.tr(lang, 'set.' + id + '.open'), 'btn') + '</div>'; };
    var pause = s.pause && h.safeUrl(s.pause.url)
      ? '<label class="field"><span class="muted">' + T('set.pause.heading') + '</span><input id="pause-line" type="text" readonly value="' + h.esc(PAUSE_LINE) + '"></label>' + copyButton(lang, h, { from: 'pause-line', label: 'set.pause.copy', done: 'set.pause.copied' }) + open('pause', s.pause.url)
      : '<p class="muted">' + T('set.pause.none') + '</p>';
    return head + '<p class="lead">' + T('settings.lead') + '</p>' + pages +
      card(lang, h, 'second', '<p class="muted"><strong>' + T('set.second.soon') + '</strong></p>') + card(lang, h, 'cap', local('cap', 'now')) +
      card(lang, h, 'people', open('people', s.people && s.people.url)) + card(lang, h, 'pause', pause) + '</section>';
  }

  /** T31b (#652): the card "A new version is available" (only `available` / `major`; `current` and an older document without `update` draw nothing). Links only: the page changes nothing. */
  function update(status, lang, h) {
    var u = status && status.update;
    if (!u || (u.state !== 'available' && u.state !== 'major') || typeof u.latest !== 'string' || typeof u.current !== 'string') return '';
    var T = function (k, v) { return h.esc(h.tr(lang, k, v)); };
    var pr = u.state === 'available' && h.safeUrl(u.prUrl) ? h.link(u.prUrl, h.tr(lang, 'update.check'), 'btn') : '';
    var notes = h.safeUrl(u.notesUrl) ? h.link(u.notesUrl, h.tr(lang, 'update.notes'), 'plain') : '';
    var how = u.state === 'major' ? 'update.major' : pr ? '' : 'update.how';
    return '<div class="card update update-' + h.esc(u.state) + '" id="update"><h3>' + T('update.heading', { latest: u.latest, current: u.current }) + '</h3>' + (how ? '<p>' + T(how) + '</p>' : '') +
      (pr || notes ? '<div class="app">' + pr + notes + '</div>' : '') + '</div>';
  }

  return { steps: steps, desk: desk, ideas: ideas, done: done, settings: settings, update: update, asleepItems: asleepItems, unread: unread, emptyKey: emptyKey, ideaHref: ideaHref, PAUSE_LINE: PAUSE_LINE, SHOWN_ACTIVITY: SHOWN_ACTIVITY };
});

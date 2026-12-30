// ui/js/render.js — the pure function `render(status, lang)` -> an HTML string with the three screens (guide, checklist, right now) (T10e, #259).
// No DOM, no network, no storage: the same file runs in the browser (window.TeamwainRender) and in the tests (CommonJS). Every value from status.json is escaped; a link is shown only when it is plain https.
// `status` = the document of core/ui/status.mjs (version 1) or null (the page could not read it: the guide is still shown).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./strings.js'), require('./render-desk.js'));
  else root.TeamwainRender = factory(root.TeamwainStrings, root.TeamwainRenderDesk);
})(typeof self !== 'undefined' ? self : this, function (S, D) {
  var ICON = { auto: '🤖', ai: '🧠', user: '👤', optional: '⚪' };
  var MARK = { done: '✅', todo: '⬜', unknown: '⚠️', manual: '☑️' };
  var FLOW = ['idea', 'ai', 'check', 'preview'];

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  /** Plain https link without credentials, or ''. */
  function safeUrl(u) {
    if (typeof u !== 'string' || u.length > 300 || !/^https:\/\/[^\s"'<>\\]+$/.test(u) || /^https:\/\/[^/]*@/.test(u)) return '';
    return u;
  }
  function tr(lang, key, vars) {
    var dict = S[lang] || S.en;
    var text = dict[key] != null ? dict[key] : (S.en[key] != null ? S.en[key] : key);
    return String(text).replace(/\{(\w+)\}/g, function (m, k) { return vars && vars[k] != null ? String(vars[k]) : m; });
  }
  function pick(texts, lang) { return (texts && (texts[lang] || texts.en)) || {}; }
  function link(url, label, cls) {
    var u = safeUrl(url);
    return u ? '<a class="' + cls + '" href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(label) + '</a>' : '';
  }

  function guide(lang) {
    var T = function (k, v) { return esc(tr(lang, k, v)); };
    var flow = FLOW.map(function (id, i) {
      return '<li class="card node n' + i + '"><strong>' + T('flow.' + id) + '</strong><small>' + T('flow.' + id + 'Why') + '</small></li>';
    }).join('');
    var who = ['auto', 'ai', 'user'].map(function (w) {
      return '<li class="card who who-' + w + '"><span class="icon" aria-hidden="true">' + ICON[w] + '</span><div><strong>' + T('who.' + w) + '</strong><p>' + T('who.' + w + '.why') + '</p></div></li>';
    }).join('');
    return '<section id="screen-guide" class="screen" data-screen="guide"><h2>' + T('guide.heading') + '</h2><p class="lead">' + T('guide.intro') + '</p>' +
      '<h3>' + T('guide.flowHeading') + '</h3><ol class="flow">' + flow + '</ol>' +
      '<h3>' + T('guide.whoHeading') + '</h3><ul class="whos">' + who + '</ul></section>';
  }

  function row(item, lang) {
    var x = pick(item.text, lang);
    var state = item.optional && item.state !== 'done' ? 'optional' : item.state;
    var mark = item.optional && item.state !== 'done' ? ICON.optional : (MARK[item.state] || MARK.unknown);
    var note = item.state === 'unknown' && !item.optional ? '<span class="note">' + esc(tr(lang, 'checklist.unknown')) + '</span>' : item.state === 'manual' ? '<span class="note">' + esc(tr(lang, 'checklist.manual')) + '</span>' : '';
    var mins = item.minutes ? '<span class="mins">' + esc(tr(lang, 'checklist.minutes', { n: item.minutes })) + '</span>' : '';
    var button = item.state !== 'done' && item.state !== 'manual' ? link(item.url, tr(lang, 'checklist.doNow'), 'btn') : '';
    var extra = item.state !== 'done' && item.state !== 'manual' ? link(item.extraUrl, tr(lang, item.id === 'step-ruleset' ? 'checklist.extraLock' : 'checklist.extra'), 'btn quiet') : ''; // T10l: the second link (Routines package; T88d: the file of the lock)
    var why = item.optional && x.risk ? x.risk : x.why;
    return '<li class="card item state-' + esc(state) + ' who-' + esc(item.who) + '"><span class="mark" aria-hidden="true">' + mark + '</span><div class="body"><strong>' + esc(x.what) + '</strong> ' + note +
      '<p>' + esc(why) + '</p><div class="meta"><span class="who-tag">' + (ICON[item.optional ? 'optional' : item.who] || '') + '</span>' + mins + button + extra + '</div></div></li>';
  }

  function checklist(status, lang, h) {
    var head = '<section id="screen-checklist" class="screen" data-screen="checklist"><h2>' + esc(tr(lang, 'checklist.heading')) + '</h2>';
    if (!status) return head + h.none(lang, null) + '</section>';
    var p = status.progress;
    var pct = p.total ? Math.round((100 * p.done) / p.total) : 0;
    var counted = status.items.filter(function (i) { return !i.optional; });
    var optional = status.items.filter(function (i) { return i.optional; });
    var out = head + '<p class="progress-line"><strong>' + esc(tr(lang, 'checklist.progress', { done: p.done, total: p.total })) + '</strong>' + (p.total && p.done === p.total ? ' · ' + esc(tr(lang, 'checklist.allDone')) : '') + '</p>' +
      '<progress class="bar" max="100" value="' + pct + '">' + pct + '%</progress>';
    out += '<ul class="items">' + counted.map(function (i) { return row(i, lang); }).join('') + '</ul>';
    if (optional.length) out += '<h3>' + esc(ICON.optional + ' ' + tr(lang, 'checklist.optionalHeading')) + '</h3><p class="muted">' + esc(tr(lang, 'checklist.optionalNote')) + '</p><ul class="items optional">' + optional.map(function (i) { return row(i, lang); }).join('') + '</ul>';
    return out + '</section>';
  }

  function when(iso, lang) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  }

  /** The "AI" card (T12d, #268): the sentence of the factory about the limit + a link to the usage page of the person's plan. Older documents have no `ai`: no card. */
  function ai(status, lang) {
    var a = status && status.ai;
    if (!a || ['running', 'resting', 'token', 'unknown'].indexOf(a.state) < 0) return '';
    var text = pick(a.text, lang).text || '';
    var l = [a.state === 'unknown' ? link(a.actionsUrl, tr(lang, 'ai.actions'), 'plain') : '', link(a.url, tr(lang, 'ai.limits'), 'plain')].filter(Boolean).join(' · ');
    return '<div class="card ai ai-' + esc(a.state) + '" id="ai"><h3>' + esc(tr(lang, 'ai.heading')) + '</h3><p><span aria-hidden="true">' + (a.state === 'running' ? '🟢' : a.state === 'resting' ? '😴' : a.state === 'unknown' ? '❔' : '🔑') + '</span> <strong>' + esc(text) + '</strong></p>' + (l ? '<p class="muted">' + l + '</p>' : '') + '</div>';
  }

  /** T53 (#548): "AI has been idle since HH:MM" + the Run now link, only while the hourly chat task is behind its promise. */
  function aiStall(status, lang) {
    var a = status && status.aiStall;
    if (!a || !a.text) return '';
    return '<div class="card ai ai-token" id="ai-stall"><h3>' + esc(tr(lang, 'ai.heading')) + '</h3><p><span aria-hidden="true">\u23F8\uFE0F</span> <strong>' + esc(pick(a.text, lang).text || '') + '</strong></p><p class="muted">' + link(a.url, tr(lang, 'aiStall.runNow'), 'plain') + '</p></div>';
  }

  /** T41g (#864): GitHub switched off the regular jobs after two months without a change: what it means and a link to each job. Older documents have no `pulpit.asleep`: no card. */
  function asleep(status, lang) {
    var items = D.asleepItems(status, helpers());
    if (!items.length) return '';
    return '<div class="card error" id="asleep" role="alert"><h3>' + esc(tr(lang, 'err.failure.heading')) + '</h3><p><strong>' + esc(pick(status.pulpit.asleep.text, lang).text || '') + '</strong></p><ul class="activity">' + items.map(function (i) {
      return '<li class="act">' + link(i.url, i.name, 'plain') + '</li>';
    }).join('') + '</ul></div>';
  }

  /** A number for the page: finite and not negative, else a dash. */
  function num(v) { return typeof v === 'number' && isFinite(v) && v >= 0 ? String(v) : '\u2014'; }
  /** 0-100 for a <progress>: a share of the limit, capped (the real number is in the text). Not a number = null (no bar). */
  function share(v) { return typeof v === 'number' && isFinite(v) && v >= 0 ? Math.min(100, Math.round(v)) : null; }
  function bar(value, label) { return '<progress class="bar" max="100" value="' + value + '" aria-label="' + esc(label) + '">' + value + '%</progress>'; }
  function day(iso) { var d = new Date(iso); return isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10); }

  /** T23b (#452): the last weeks as bars (a <progress> per week: no inline style, readable by a screen reader) with the same numbers as text. The list is the data; the caption says what it is. */
  function trend(u, lang) {
    var weeks = (u.weeks || []).filter(function (w) { return w && w.total && typeof w.weekStart === 'string' && day(w.weekStart); });
    if (!weeks.length) return '';
    var rows = weeks.map(function (w) {
      var date = day(w.weekStart);
      var label = tr(lang, 'usage.trend.week', { date: date });
      var pct = share(w.total.pctWeek);
      var text = !w.tasks ? tr(lang, 'usage.trend.none')
        : w.total.pctWeek != null ? tr(lang, 'usage.trend.row', { pct: num(w.total.pctWeek), avg: num(w.average && w.average.pctWeek) })
          : tr(lang, 'usage.trend.rowTokens', { tokens: num(w.total.tokens), avg: num(w.average && w.average.tokens) });
      return '<li><span class="wk">' + esc(label) + '</span>' + (pct !== null ? bar(pct, tr(lang, 'usage.trend.bar', { date: date })) : '') + '<span class="muted">' + esc(text) + '</span></li>';
    }).join('');
    return '<h4>' + esc(tr(lang, 'usage.trend.heading')) + '</h4><p class="muted">' + esc(tr(lang, 'usage.trend.caption')) + '</p><ol class="trend">' + rows + '</ol>';
  }

  /** T23a (#418) + T23b (#452): the card "Usage": the bar "this week against the limit", the last 4 weeks, the average per task and the top 5 most expensive tasks (numbers only; no money). Older documents have no `usage`: no card. */
  function usage(status, lang) {
    var u = status && status.usage;
    if (!u || typeof u !== 'object' || !u.total) return '';
    var n = num;
    var used = share(u.total.pctWeek);
    var limit = used !== null ? '<p><strong>' + esc(tr(lang, 'usage.limit', { pct: n(u.total.pctWeek) })) + '</strong></p>' + bar(used, tr(lang, 'usage.limit.bar')) : '<p class="muted">' + esc(tr(lang, 'usage.limit.unknown')) + '</p>';
    var top = (u.top || []).filter(function (i) { return i && typeof i.number === 'number'; }).map(function (i) {
      var label = tr(lang, 'usage.top.item', { kind: tr(lang, 'now.' + (i.kind === 'pr' ? 'pr' : 'issue')), n: i.number, roles: (i.roles || []).join(', '), runs: i.runs, value: n(i.value) + ' ' + tr(lang, 'usage.unit.' + (u.metric === 'tokens' ? 'tokens' : 'pctWeek')) });
      var l = safeUrl(i.url);
      return '<li class="act">' + (l ? '<a href="' + esc(l) + '" target="_blank" rel="noopener noreferrer">' + esc(label) + '</a>' : esc(label)) + '</li>';
    }).join('');
    return '<div class="card usage" id="usage"><h3>' + esc(tr(lang, 'usage.heading')) + '</h3>' + limit + '<p class="muted">' + esc(tr(lang, 'usage.week', { runs: u.runs, tasks: u.tasks })) + '</p>'
      + '<p>' + esc(tr(lang, 'usage.total', { pct: n(u.total.pctWeek), tokens: n(u.total.tokens) })) + '</p>'
      + '<p>' + esc(tr(lang, 'usage.average', { pct: n(u.average && u.average.pctWeek), tokens: n(u.average && u.average.tokens) })) + '</p>'
      + (u.estimated ? '<p class="muted">' + esc(tr(lang, 'usage.estimated')) + '</p>' : '')
      + trend(u, lang)
      + (top ? '<h4>' + esc(tr(lang, 'usage.topHeading')) + '</h4><ul class="activity">' + top + '</ul>' : '') + '</div>';
  }

  /** T23b (#452): the tile "Passed on the first try" (7 and 30 days). No `retro` (the ledger of T20a has no rows yet) = the tile says "no data yet", never a 0 %. */
  function firstPass(status, lang) {
    var r = status && status.retro;
    var windows = r && typeof r === 'object' ? [['week', 'firstpass.days7'], ['month', 'firstpass.days30']].map(function (p) {
      var w = r[p[0]];
      var label = tr(lang, p[1]);
      if (!w || typeof w.pct !== 'number' || !isFinite(w.pct)) return '<li><span class="muted">' + esc(tr(lang, 'firstpass.none', { label: label })) + '</span></li>';
      var pct = Math.max(0, Math.min(100, Math.round(w.pct)));
      return '<li><span>' + esc(tr(lang, 'firstpass.line', { label: label, pct: pct, done: num(w.firstPass), tasks: num(w.tasks) })) + '</span>' + bar(pct, tr(lang, 'firstpass.bar', { label: label })) + '</li>';
    }).join('') : '';
    return '<div class="card firstpass" id="firstpass"><h3>' + esc(tr(lang, 'firstpass.heading')) + '</h3>'
      + (windows ? '<ul class="trend">' + windows + '</ul><p class="muted">' + esc(tr(lang, 'firstpass.hint')) + '</p>' + stopTrend(r, lang) : '<p class="empty">' + esc(tr(lang, 'firstpass.empty')) + '</p>') + '</div>';
  }

  /** T20c (#483): STOPs and fix rounds of the last 4 weeks, oldest first (numbers only). Older documents have no `retro.trend`: no block. */
  function stopTrend(r, lang) {
    var t = r && Array.isArray(r.trend) && r.trend.length === 4 ? r.trend : null;
    if (!t) return '';
    return '<h4>' + esc(tr(lang, 'firstpass.trend.heading')) + '</h4><ul class="trend">' + t.map(function (w, i) {
      return '<li><span class="wk">' + esc(tr(lang, 'firstpass.trend.w' + i)) + '</span><span class="muted">' + esc(tr(lang, 'firstpass.trend.row', { stops: num(w && w.stops), fix: num(w && w.fixRounds) })) + '</span></li>';
    }).join('') + '</ul><p class="muted">' + esc(tr(lang, 'firstpass.trend.caption')) + '</p>';
  }

  /** T14l (#341): the card "Don't know what to build?" - only a link to the advisor prompt (status.json carries it only while the profile is undecided). Older documents have no `advisor`: no card. */
  function advisor(status, lang) {
    var b = status && status.advisor && link(status.advisor.url, tr(lang, 'advisor.open'), 'btn');
    if (!b) return '';
    return '<div class="card" id="advisor"><h3>' + esc(tr(lang, 'advisor.heading')) + '</h3><p>' + esc(tr(lang, 'advisor.text')) + '</p><div class="app">' + b + '</div></div>';
  }

  /** T18c (#358): the card "Custom domain": the name, one sentence about the state and (at most) two links. Older documents / projects without a domain have no `domain`: no card. */
  function domain(status, lang) {
    var d = status && status.domain;
    if (!d || typeof d.name !== 'string' || !/^[a-z0-9.-]{1,253}$/.test(d.name)) return '';
    var state = ['ok', 'dns', 'settings', 'https', 'dns-ok', 'unknown'].indexOf(d.state) >= 0 ? d.state : 'unknown';
    var icon = state === 'ok' ? '🟢' : state === 'unknown' ? '❔' : '🟡';
    var links = [state === 'ok' ? link(d.url, tr(lang, 'domain.open', { name: d.name }), 'btn') : '', state === 'settings' || state === 'https' ? link(d.settingsUrl, tr(lang, 'domain.settings'), 'btn') : ''].filter(Boolean).join('');
    return '<div class="card domain domain-' + esc(state) + '" id="domain"><h3>' + esc(tr(lang, 'domain.heading')) + '</h3><p><span aria-hidden="true">' + icon + '</span> <strong>' + esc(d.name) + '</strong></p><p>' + esc(tr(lang, 'domain.state.' + state, { name: d.name })) + '</p>' + (links ? '<div class="app">' + links + '</div>' : '') + '</div>';
  }

  /** T19a (#391): the card "Waiting for your answers": links to the issues the factory asked about (number + link only). Older documents have no `waiting`: no card. */
  function waiting(status, lang) {
    var w = status && status.waiting;
    var items = w && Array.isArray(w.items) ? w.items.filter(function (i) { return i && typeof i.number === 'number' && safeUrl(i.url); }) : [];
    if (!items.length) return '';
    return '<div class="card waiting" id="waiting"><h3>' + esc(tr(lang, 'waiting.heading')) + '</h3><p>' + esc(tr(lang, 'waiting.text')) + '</p><ul class="activity">' + items.map(function (i) {
      return '<li class="act"><a href="' + esc(safeUrl(i.url)) + '" target="_blank" rel="noopener noreferrer">' + esc(tr(lang, 'waiting.item', { n: i.number })) + '</a></li>';
    }).join('') + '</ul></div>';
  }

  /** T48b (#546): the QR of the app as an image (a `data:` URI: an image never runs a script). Only our own shape of SVG is accepted. */
  var QR_SVG = /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 \d{2,3} \d{2,3}" shape-rendering="crispEdges"><rect width="\d{2,3}" height="\d{2,3}" fill="#fff"\/><path fill="#000" d="[MhvzHV0-9 -]{1,30000}"\/><\/svg>$/;
  function qrFigure(svg, altKey, scanKey, lang) {
    if (typeof svg !== 'string' || !QR_SVG.test(svg)) return '';
    return '<figure class="qr"><img src="data:image/svg+xml,' + encodeURIComponent(svg) + '" alt="' + esc(tr(lang, altKey)) + '" width="140" height="140"><figcaption class="muted">' + esc(tr(lang, scanKey)) + '</figcaption></figure>';
  }
  function qr(status, lang) { return qrFigure(status.app && status.app.qrSvg, 'now.qrAlt', 'now.scan', lang); }

  /** `bare` = the main screen: no "Task #12" (numbers live under "For IT" and on the status screen); `after` = finished HTML behind the sentence. */
  function act(a, lang, bare, after) {
    var text = pick(a.text, lang).text || '';
    var l = safeUrl(a.url);
    var kind = bare ? '' : '<span class="kind">' + esc(tr(lang, 'now.' + (a.kind === 'pr' ? 'pr' : 'issue'))) + ' #' + esc(a.number) + '</span> ';
    return '<li class="act act-' + esc(a.status) + '">' + kind + (l ? '<a href="' + esc(l) + '" target="_blank" rel="noopener noreferrer">' + esc(text) + '</a>' : esc(text)) + (after || '') + '</li>';
  }

  function now(status, lang, h) {
    var head = '<section id="screen-now" class="screen" data-screen="now"><h2>' + esc(tr(lang, 'set.state.heading')) + '</h2>';
    if (!status) return head + h.none(lang, null) + '</section>';
    var app = safeUrl(status.app && status.app.url);
    var out = head + D.unread(status, lang, helpers()) + asleep(status, lang) + waiting(status, lang) + ai(status, lang) + aiStall(status, lang) + usage(status, lang) + firstPass(status, lang) + '<div class="app">' + (app ? link(app, tr(lang, 'now.openApp'), 'btn') + qr(status, lang) : '<p class="muted">' + esc(tr(lang, 'now.noApp')) + '</p>') + '</div>' + domain(status, lang) + D.update(status, lang, helpers());
    if (!status.activity.length) out += '<p class="empty">' + esc(tr(lang, D.emptyKey(status, 'now.empty'))) + '</p>';
    else out += '<ul class="activity">' + status.activity.map(function (a) { return act(a, lang); }).join('') + '</ul>';
    return out + '<p class="muted stamp">' + esc(tr(lang, 'now.updated', { when: when(status.generatedAt, lang) })) + ' · ' + esc(tr(lang, 'now.source.' + (status.source === 'local' ? 'local' : 'workflow'))) + '</p></section>';
  }

  function field(role, kind, label) {
    var type = kind === 'token' ? 'password' : 'text';
    return '<label class="field"><span>' + esc(label) + '</span><input type="' + type + '" data-composer="' + kind + '" data-role="' + esc(role) + '" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"><small class="err" role="alert" data-err="' + esc(role) + '-' + kind + '"></small></label>';
  }
  /** The secret composer: empty fields, filled in by the person in the browser (composer.js). Only the NAMES of the variables come from status.json. */
  function secret(status, lang) {
    var head = '<section id="screen-secret" class="screen" data-screen="secret"><h2>' + esc(tr(lang, 'secret.heading')) + '</h2>';
    var sec = status && status.secrets;
    var roles = sec && Array.isArray(sec.roles) ? sec.roles.filter(function (r) { return r && /^[a-z][a-z0-9-]{0,39}$/.test(r.role) && /^[A-Z][A-Z0-9_]{0,63}$/.test(r.idName) && /^[A-Z][A-Z0-9_]{0,63}$/.test(r.tokenName); }) : [];
    if (!sec || !roles.length || !/^[A-Z][A-Z0-9_]{0,63}$/.test(sec.name)) return head + '<p class="empty">' + esc(tr(lang, 'secret.none')) + '</p></section>';
    var rows = roles.map(function (r) {
      return '<fieldset class="card role"><legend>' + esc(tr(lang, 'secret.role', { role: r.role })) + '</legend>' + field(r.role, 'id', tr(lang, 'secret.idLabel', { name: r.idName })) + field(r.role, 'token', tr(lang, 'secret.tokenLabel', { name: r.tokenName })) + '</fieldset>';
    }).join('');
    return head + '<p class="lead">' + esc(tr(lang, 'secret.intro', { name: sec.name })) + '</p><p class="card privacy">🔒 ' + esc(tr(lang, 'secret.privacy')) + '</p>' +
      '<div class="composer" data-composer-box data-name="' + esc(sec.name) + '" data-lang="' + esc(lang) + '" data-roles="' + esc(JSON.stringify(roles)) + '">' + rows +
      '<label class="field"><span>' + esc(tr(lang, 'secret.outLabel', { name: sec.name })) + '</span><textarea data-composer-out readonly rows="' + (roles.length * 2 + 1) + '" autocomplete="off" spellcheck="false"></textarea></label>' +
      '<p class="muted">' + esc(tr(lang, 'secret.replace')) + '</p><p class="msg" role="status" data-composer-msg>' + esc(tr(lang, 'secret.ready', { n: 0, total: roles.length })) + '</p>' +
      '<div class="meta"><button type="button" class="btn" data-composer-copy disabled>' + esc(tr(lang, 'secret.copy')) + '</button>' + link(sec.url, tr(lang, 'secret.open'), 'btn quiet') + '</div></div></section>';
  }

  /** "Undo the last change" (T12b): only a LINK to the run page of the workflow on GitHub (the GitHub UI asks for the login); the page holds no token and sends nothing. Older documents have no `undo`: no card. */
  function undo(status, lang) {
    var T = function (k) { return esc(tr(lang, k)); };
    var b = status && status.undo && link(status.undo.url, tr(lang, 'undo.open'), 'btn');
    if (!b) return '';
    return '<div class="card" id="undo"><h3>' + T('undo.heading') + '</h3><p>' + T('undo.intro') + '</p><p>' + T('undo.what') + '</p><p class="muted">' + T('undo.how') + '</p><div class="app">' + b + '</div><p class="muted">' + T('undo.note') + '</p></div>';
  }

  /** Help button + the card of costs. Links are the ones of status.json (plain https only). */
  function help(status, lang) {
    var T = function (k) { return esc(tr(lang, k)); };
    var h = status && status.help && link(status.help.url, tr(lang, 'help.open'), 'btn');
    var c = status && status.costs || {};
    var links = [link(c.github, tr(lang, 'cost.linkGithub'), 'plain'), link(c.claude, tr(lang, 'cost.linkClaude'), 'plain')].filter(Boolean).join(' · ');
    return '<section id="screen-help" class="screen" data-screen="help"><h2>' + T('help.heading') + '</h2><p class="lead">' + T('help.intro') + '</p>' +
      '<div class="app">' + (h || '') + '</div><p class="muted">' + T('help.warn') + '</p><p><a class="plain" href="#guide">' + T('help.guide') + '</a></p>' + undo(status, lang) +
      '<div class="card" id="costs"><h3>' + T('cost.heading') + '</h3><ul><li>' + T('cost.github') + '</li><li>' + T('cost.claude') + '</li><li>' + T('cost.public') + '</li></ul><p class="muted">' + T('cost.noPrices') + ' ' + links + '</p></div></section>';
  }

  /** `quiet` = a first load that failed: the sentence about signing in is the only message, the screens stay silent. */
  function none(lang, problem, quiet) {
    return quiet ? '' : '<div class="empty"><strong>' + esc(tr(lang, 'none.heading')) + '</strong><p>' + esc(tr(lang, problem === 'gh' ? 'none.gh' : problem === 'old' ? 'none.old' : 'none.body')) + '</p></div>';
  }

  /** T28e (#471): the helpers of the Desk / Settings screens and cards (render-desk.js). */
  function helpers(quiet) { return { esc: esc, safeUrl: safeUrl, tr: tr, link: link, pick: pick, none: function (lang, problem) { return none(lang, problem, quiet); }, qr: qrFigure, act: act, advisor: advisor, share: share, num: num }; }

  /** @param {object|null} status document version 1 (validated by the caller) @param {'en'|'cs'|'de'} lang @param {{ problem?: 'gh' }} [o] */
  function render(status, lang, o) {
    var L = lang === 'cs' || lang === 'de' ? lang : 'en';
    var s = status && status.v === 1 && Array.isArray(status.items) && Array.isArray(status.activity) && status.progress ? status : null; // an older document (no secrets / help / costs) is still drawn
    var gh = !!(o && o.problem === 'gh');
    var h = helpers(gh && !s);
    var signIn = gh && s ? '<p class="problem" role="alert">' + esc(tr(L, 'none.gh')) + '</p>' : ''; // over the last known status
    return signIn + D.desk(s, L, h) + D.ideas(s, L, h) + D.done(s, L, h) + guide(L) + checklist(s, L, h) + now(s, L, h) + D.settings(s, L, h) + secret(s, L) + help(s, L) + (gh && !s ? '<div class="problem">' + none(L, 'gh') + '</div>' : '');
  }
  return { render: render, esc: esc, safeUrl: safeUrl, tr: tr };
});

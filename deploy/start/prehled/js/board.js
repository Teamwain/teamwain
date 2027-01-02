// deploy/start/prehled/js/board.js — T86n (#1093): what the team is working on right now, what it has done this month and the sentence on top. Pure functions -> an HTML string (`summary` -> sentences without HTML).
// Only what the server sent is said (worker/src/desk.mjs, desk-team.mjs); null = it could not be read. The helpers (esc, link, tr, …) come from render.js in `h`.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TeamwainDeskBoard = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var SHOWN = 5;
  /** Up to this many finished things the usual time would be a chance, not a habit. */
  var TOO_FEW = 3;
  var COLUMNS = ['idea', 'build', 'check', 'you'];
  /** State of a task or a change -> its column. */
  var COLUMN_OF = { idea: 'idea', draft: 'idea', ready: 'idea', running: 'build', blocked: 'build', checking: 'check', review: 'you' };
  var HOUR = 60, DAY = 24 * HOUR;

  /** The cards of every column. "Waiting for you" is exactly the list the person may decide on (`waiting`); a task in review without such a change is still being checked. */
  function columns(data, waiting) {
    var out = { idea: [], build: [], check: [], you: [] };
    var tasks = data.tasks || [], jobs = data.jobs || [];
    var offered = waiting.map(function (c) { return c.task; }), known = tasks.map(function (t) { return t.number; });
    var jobOf = function (n) { return jobs.filter(function (j) { return n && j.task === n; })[0] || null; };
    var put = function (x, state, task) { var c = COLUMN_OF[state]; if (c) out[c].push({ title: x.title, url: x.url, state: state, job: jobOf(task) }); };
    waiting.forEach(function (c) { put(c, 'review', c.task); });
    tasks.forEach(function (t) { if (offered.indexOf(t.number) < 0) put(t, t.state === 'review' ? 'checking' : t.state, t.number); });
    (data.changes || []).forEach(function (c) { // a change of no listed task; without a state it is work somebody has begun
      if (c.state === 'review' || known.indexOf(c.task) >= 0) return;
      if (c.state) put(c, c.state, c.task); else out.build.push({ title: c.title, url: c.url, state: 'draft', job: jobOf(c.task) });
    });
    COLUMNS.forEach(function (k) { out[k] = out[k].filter(function (x) { return x.job; }).concat(out[k].filter(function (x) { return !x.job; })); }); // who really works is never hidden behind "and 3 more"
    return out;
  }

  /** The one small line of a card, only when it adds something to the name of the column. */
  function note(x, s, h) {
    if (x.job) return '<span class="extra job"><span class="dot ok" aria-hidden="true"></span>' + h.esc(h.tr(s.lang, 'job', { who: h.tr(s.lang, 'who.' + x.job.who), at: h.since(x.job.since, s.lang, s.readAt) })) + '</span>';
    return x.state === 'blocked' || x.state === 'ready' ? '<span class="extra muted">' + h.esc(h.tr(s.lang, 'card.' + x.state)) + '</span>' : '';
  }
  function board(s, waiting, moreUrl, h) {
    var T = function (k, v) { return h.esc(h.tr(s.lang, k, v)); };
    var all = columns(s.data, waiting), cut = !!s.data.more; // cut = GitHub has more than was read: a count is "at least" and an empty column proves nothing
    return '<section class="team"><h3 id="team-h">' + T('work.heading') + '</h3><div class="cols">' + COLUMNS.map(function (k) {
      var list = all[k], rest = list.length - SHOWN;
      var cards = list.slice(0, SHOWN).map(function (x) { return '<li class="' + (k === 'you' ? 'wait' : 'card') + '">' + (h.link(x.url, x.title, 'name') || '<span class="name">' + h.esc(x.title) + '</span>') + note(x, s, h) + '</li>'; }).join('');
      var total = list.length || !cut ? ' <span class="total muted">' + h.esc(count(s, h, list.length, cut)) + '</span>' : '';
      return '<div class="col col-' + k + '"><h4>' + T('col.' + k) + total + '</h4>' + (cards ? '<ul>' + cards + '</ul>' : '<p class="muted">' + T(cut ? 'col.cut' : 'col.' + k + '.none') + '</p>') + (rest > 0 ? h.link(moreUrl, h.tr(s.lang, 'col.more', { n: count(s, h, rest, cut) }), 'plain') : '') + '</div>';
    }).join('') + '</div></section>';
  }

  /** What was accepted after `since` -> `{ n, more }` (more = at least n), or null when it is not known. */
  function newSince(data, since) {
    if (!since) return null;
    var n = (data.last || []).filter(function (c) { return c.merged && Date.parse(c.at) > Date.parse(since); }).length;
    var more = !!data.lastFrom && Date.parse(data.lastFrom) > Date.parse(since);
    return n || !more ? { n: n, more: more } : null;
  }
  /** The sentences about the app and about what is new; what is not known is left out. */
  function summary(s, h) {
    var p = s.data.published, news = newSince(s.data, s.since), at = h.day(s.since, s.lang), out = [];
    if (p) out.push(h.tr(s.lang, p.ok === true ? 'top.published' : 'top.unpublished', { when: h.day(p.at, s.lang) && ' (' + h.day(p.at, s.lang) + ')' })); // the time may not be known
    if (news) out.push(news.n ? h.tr(s.lang, 'top.new', { at: at, n: count(s, h, news.n, news.more) }) : h.tr(s.lang, 'top.nothing', { at: at }));
    return out;
  }
  function count(s, h, n, more) { return more ? h.tr(s.lang, 'atLeast', { n: n }) : String(n); }

  /** "2 days", "5 hours" in the language of the page. */
  function lasted(minutes, lang, h) {
    if (minutes < HOUR) return h.tr(lang, 'time.short');
    var days = minutes >= 2 * DAY;
    return new Intl.NumberFormat(lang, { style: 'unit', unit: days ? 'day' : 'hour', unitDisplay: 'long' }).format(Math.round(minutes / (days ? DAY : HOUR)));
  }
  /** Three numbers side by side. What is not known has no field; `month` missing altogether = the server is older than this page and there is no such part. */
  function month(s, h) {
    var m = s.data.month, T = function (k) { return h.esc(h.tr(s.lang, k)); };
    if (m === undefined) return '';
    var fields = '', field = function (key, value, small) { fields += '<li><span class="muted">' + T(key) + '</span><strong>' + h.esc(value) + '</strong>' + (small ? '<span class="muted">' + T(small) + '</span>' : '') + '</li>'; };
    var number = function (key, n, more) { if (n || !more) field(key, count(s, h, n, more)); }; // "at least 0" says nothing
    var none = m && !m.done && !m.more.done;
    if (m && !none) number('month.done', m.done, m.more.done);
    if (m && m.timed > TOO_FEW && typeof m.minutes === 'number') field('month.time', lasted(m.minutes, s.lang, h), 'month.time.note');
    if (m && (m.done || m.returned)) number('month.returned', m.returned, m.more.returned);
    var words = !m ? 'month.unknown' : none ? 'month.none' : fields ? '' : 'month.full';
    return '<section class="month"><h3>' + T('month.heading') + '</h3>' + (words ? '<p class="muted">' + T(words) + '</p>' : '') + (fields ? '<ul class="card facts">' + fields + '</ul>' : '') + '</section>';
  }
  return { columns: columns, board: board, summary: summary, month: month, newSince: newSince, SHOWN: SHOWN };
});

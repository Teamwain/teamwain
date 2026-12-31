// wizard/js/steps.js — T153 (#1339): how far the steps made from an agreed plan really are, and one "Yes, build all the steps" when they wait for the person. The page says that something is being built only when it is.
// The steps are read by the browser of the person (plan-desk.js); our server gets none of it. Everything of the project is plain text here: it is cleaned, cut and escaped, never markup and never an instruction.
// Pure functions and HTML strings; the same file runs in the browser (window.WizardSteps) and in the tests (CommonJS).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./change.js'));
  else root.WizardSteps = factory(root.WizardChange);
})(typeof self !== 'undefined' ? self : this, function (CH) {
  'use strict';

  /** The marks of the states in both languages a project may have (core/protocol/tokens.mjs; a test compares them). The first of a row is Czech, the second English: a step is let go in the language it waits in. */
  const LABELS = Object.freeze({ waiting: ['prompt:navrh', 'prompt:draft'], ready: ['prompt:pripraveno', 'prompt:ready'], queued: ['prompt:ve-fronte', 'prompt:queued'], running: ['prompt:bezi', 'prompt:running'], review: ['prompt:review'], merged: ['prompt:slouceno', 'prompt:merged'], blocked: ['prompt:blokovano', 'prompt:blocked'] });
  const TASK = 'prompt', ASKS = 'teamwain:ceka-na-info', SOURCE = '<!-- teamwain-idea-source: #';
  /** The one task that builds the whole first version (core/human/constants.mjs; a test compares them). */
  const FIRST = '<!-- teamwain-first-version v1 -->';
  const isFirst = (i) => String(i.body || '').split(/\r\n?|\n/).includes(FIRST);
  /** Longer than this without anybody taking a step that is ready (the hourly task comes once an hour): the page stops saying "within the hour". */
  const LATE_MS = 3 * 3600 * 1000;
  /** A step taken longer ago than this without any change: its task may have died, so the page does not claim that it is being built. The project calls it stuck after the same time (limits.stuckAfterHours; a test compares them). */
  const RUN_MS = 4 * 3600 * 1000;
  /** CH42: how long after the merge the page still waits for the link to the finished app. */
  const APP_MS = 10 * 60 * 1000;
  const TITLE_MAX = 160, WHY_MAX = 240, WHY_MIN = 15;
  const STATES = ['waiting', 'ready', 'running', 'review', 'stuck', 'done', 'unknown'], ALL = ['waiting', 'ready', 'late', 'running', 'review', 'stuck', 'done', 'unsure'];

  const labelsOf = (i) => (Array.isArray(i.labels) ? i.labels : []).map((l) => (l && l.name) || l);
  /** One line of plain text: no control or hidden characters, so nothing turns the words around. */
  const plain = (v, max) => String(v == null ? '' : v).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  /** Which idea a task was made from, 0 = none; the first mark counts, as in the project (core/dispatch/dispatch-zadavatel.mjs ideaSourceOf). */
  function sourceOf(body) { const text = String(body || ''), at = text.indexOf(SOURCE), m = at < 0 ? null : /^(\d{1,9})\s*-->/.exec(text.slice(at + SOURCE.length)); return m ? Number(m[1]) : 0; }
  /** What the person agrees to: the whole step, so any change of it is noticed. */
  const textOf = (i) => `${i.title || ''}\n${i.body || ''}`;

  /** '' = given up, it is no step any more. */
  function stateOf(issue) {
    const on = labelsOf(issue), has = (k) => LABELS[k].some((l) => on.includes(l));
    if (has('merged')) return 'done';
    if (issue.state === 'closed') return issue.state_reason === 'not_planned' || issue.state_reason === 'duplicate' ? '' : 'done';
    return has('blocked') || on.includes(ASKS) ? 'stuck' : has('review') ? 'review' : has('running') ? 'running' : has('ready') || has('queued') ? 'ready' : has('waiting') ? 'waiting' : 'unknown';
  }
  /** The labels of a step that is let go: everything stays, only "waits" becomes "ready". */
  function released(issue) { const on = labelsOf(issue), n = LABELS.waiting.findIndex((l) => on.includes(l)); return on.filter((l) => !LABELS.waiting.includes(l)).concat(LABELS.ready[n]); }

  const stepOf = (i) => ({ number: i.number, title: plain(i.title, TITLE_MAX) || `#${i.number}`, state: stateOf(i), text: textOf(i), url: i.html_url || '', since: Date.parse(i.updated_at) || 0, ...(isFirst(i) ? { first: true } : {}) });
  /** What the page is about. What needs the person goes first; "being built" only when a step is really taken. `part` = the finished step (change.js): one press lets it go on, so a step that waits or stands still does not hide it. */
  function groupOf(list, now, part) {
    const has = (s) => list.some((x) => x.state === s), fresh = (x, ms) => !!x.since && now - x.since < ms;
    if (!list.length) return 'unsure';
    if (part && has('review') && ['ready', 'sent'].includes(part.state)) return 'review';
    for (const s of ['waiting', 'stuck', 'review']) if (has(s)) return s;
    if (has('running')) return list.some((x) => x.state === 'running' && fresh(x, RUN_MS)) ? 'running' : 'unsure';
    if (has('ready')) return list.some((x) => fresh(x, LATE_MS)) ? 'ready' : 'late'; // the steps are taken one by one: the newest change of any of them says whether it goes on
    return has('unknown') ? 'unsure' : 'done';
  }

  /** Why the steps wait, in the words the AI left under the idea, or ''. Only a sentence about the waiting, up to the place where it begins to talk about labels: the page has a button for that. */
  const WAITS = /(?<!\p{L})(?:ček|wait|wart)/iu, TECH = /štít|label|prompt|issue|pull request|https?:|workflow/i;
  function whyOf(body) {
    const text = String(body || '').replace(/\r\n?/g, '\n').split('\n').filter((l) => !/^\s*(?:<!--|[-*] |\d+\. |---|_Generated|#+ )/.test(l)).join('\n').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`]/g, '');
    for (const one of text.slice(0, 5000).split(/\n|(?<=[.!?])\s+/).map((l) => plain(l, 5000))) {
      const at = one.search(TECH), end = at < 0 ? -1 : Math.max(...[',', ';', ':', '–', '—', '('].map((c) => one.lastIndexOf(c, at)));
      const said = at < 0 ? one : end < 0 ? '' : `${one.slice(0, end).trim()}.`;
      if (WAITS.test(said) && said.length >= WHY_MIN) return said.length > WHY_MAX ? `${said.slice(0, WHY_MAX - 1)}…` : said;
    }
    return '';
  }

  /** Everything plan-desk.js gives, or what is shown when it gave something else. */
  const unsure = (url) => ({ at: 'unsure', list: [], why: '', change: '', part: null, url: url || '' });
  const valid = (s) => !!s && ALL.includes(s.at) && Array.isArray(s.list) && s.list.every((x) => !!x && Number.isSafeInteger(x.number) && typeof x.title === 'string' && typeof x.text === 'string' && STATES.includes(x.state)) && CH.valid(s.part);
  /** Everything is finished and nothing more comes: the page may stop asking. `soon` = the link to the app is still being made (plan-desk.js). */
  const over = (s) => !!s && s.at === 'done' && s.soon !== true;
  /** The address of the finished app, '' = none. */
  const appOf = (s) => (s && s.at === 'done' && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/actions\/runs\/\d+\/artifacts\/\d+$/.test(s.app || '') ? s.app : '');
  const waiting = (s) => s.list.filter((x) => x.state === 'waiting');
  const sameSteps = (a, b) => a.length === b.length && a.every((x) => b.some((y) => y.number === x.number && y.text === x.text));

  // ---- the page ----
  /** Is the page about the steps, not about "you have nothing to do"? */
  const asks = (s) => ['waiting', 'review', 'stuck', 'late', 'unsure'].includes(s.at);
  /** CH24: is the step in the hands of Claude or of the project (it is repaired, checked, merged)? The page is about it, but there is nothing to do for the person. */
  const still = (s) => s.at === 'review' && !!s.part && ['fixing', 'checking', 'sent'].includes(s.part.state);
  /** Do the steps of an older idea go before a newer one that wants nothing? They wait, are finished, or stand still; a list that could not be read does not. */
  const first = (s) => asks(s) && s.list.length > 0;
  const TITLES = { waiting: 'building.steps.title', review: 'building.steps.ready.title', stuck: 'building.steps.stuck.title', late: 'building.steps.look.title', unsure: 'building.steps.look.title', done: 'building.steps.over' };
  const LEADS = { waiting: 'building.steps.why', review: 'building.steps.ready.text', stuck: 'building.steps.stuck.text', late: 'building.steps.late', unsure: 'building.steps.unsure', ready: 'building.steps.queued', running: 'building.plan.done' };
  /** T156: the finished step as the page can offer it (change.js), null = only the way to GitHub. */
  const partOf = (s) => (s.at === 'review' && s.part) || null;
  /** T261: a project from before 0.9.0 is approved on GitHub, on the page of the change itself: not in the overview, which cannot do it either. */
  const older = (s) => s.older === true && !partOf(s) && /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(s.change);
  /** CH13: the finished step could not be read from here (GitHub refused, or did not answer): how far its check is nobody knows, and it can be approved on GitHub. */
  const blind = (s) => s.at === 'review' && s.blind === true && !partOf(s);
  const direct = (s) => older(s) || blind(s);
  const title = (s) => (partOf(s) ? CH.title(s.part) : blind(s) ? 'building.steps.blind.title' : TITLES[s.at] || 'building.done.title'), lead = (s) => (partOf(s) ? CH.lead(s.part) : s.passed && s.at === 'ready' ? 'building.change.passed' : blind(s) ? 'building.steps.blind' : LEADS[s.at] || 'building.done.lead');
  /** "Builds the first version" in the list of what comes: [look, word]. */
  const third = (s) => (s.at === 'running' ? ['running', 'now'] : s.at === 'done' ? ['done', ''] : ['pending', 'next']);

  /**
   * `o`: esc, tr, link(url, class, text), github(url) = the address when it really is one of GitHub, projectUrl, accept = the page of GitHub where our app can be given the right to see the changes ('' = nothing to accept), overview = the page where the person approves ('' = this project has none), busy, said = a sentence about the last press, again = the button of a new sign-in ('' = signed in), want / wantOpen = what should be different (change.js).
   */
  function card(s, o) {
    const esc = o.esc, tr = o.tr, first = (state) => s.list.find((x) => x.state === state), status = (text) => `<p class="hint" role="status">${esc(text)}</p>`, says = `<p class="lead">${esc(tr(lead(s)))}</p>`;
    const names = (state) => `<ol>${s.list.filter((x) => x.state === state).map((x) => `<li>${o.github(x.url) ? o.link(o.github(x.url), 'link', x.title) : esc(x.title)}</li>`).join('')}</ol>`, box = (inside) => `<section class="card the-plan" id="steps">${inside}</section>`, row = (...parts) => `<div class="row">${parts.join('')}</div>`;
    const change = (cls) => o.link((!direct(s) && o.overview) || o.github(s.change) || o.projectUrl, cls, tr('building.steps.ready.open'));
    if (partOf(s)) return CH.card(s.part, Object.assign({}, o, { names: `<h3>${esc((s.list.find((x) => x.number === s.part.step) || first('review')).title)}</h3>`, changed: s.note === 'changed' }));
    if (s.at === 'review') return says + box(names('review') + (direct(s) ? `<p id="steps-github">${esc(tr('building.steps.github'))}</p>` : '') + (blind(s) && o.accept ? `<p id="steps-accept">${esc(tr('building.steps.accept'))} ${o.link(o.accept, 'link', tr('project.make.confirm'))}</p>` : '')) + status(o.said) + row(change('btn main'), o.again);
    if (s.at === 'stuck') return says + box(names('stuck')) + status(o.said) + row(o.link(o.github(first('stuck').url) || o.projectUrl, 'btn main', tr('building.ai.project')), o.again);
    if (s.at !== 'waiting') return says + status(o.said) + row(o.link(o.projectUrl, 'btn main', tr('building.ai.project')), o.again);
    const note = s.note === 'part' ? tr('building.steps.part', { done: s.done, all: s.all }) : s.note === 'changed' ? tr('building.steps.changed') : o.said, retry = s.note === 'part' || !!o.failed;
    return says + box(names('waiting') + (s.why ? `<p class="hint">${esc(tr('building.steps.said', { text: s.why }))}</p>` : '')) + status(note)
      + row(o.again || `<button type="button" class="btn main" data-action="steps-yes"${o.busy ? ' disabled' : ''}>${esc(tr(retry ? 'project.check.retry' : 'building.steps.yes'))}</button>`, first('review') ? change('btn') : '');
  }

  return { LABELS, TASK, ASKS, SOURCE, FIRST, LATE_MS, RUN_MS, APP_MS, over, appOf, plain, sourceOf, textOf, stateOf, released, stepOf, groupOf, whyOf, unsure, valid, waiting, sameSteps, partOf, direct, asks, still, first, title, lead, third, card };
});

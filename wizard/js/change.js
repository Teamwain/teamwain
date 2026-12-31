// wizard/js/change.js — T156 (#1353): a finished step that the AI review has passed: what is new in plain words, one "Approve and go on", and "I want something different". The person never needs GitHub for it.
// The page only writes what the person pressed. The project reads it, checks everything itself and merges exactly the version named in it, or says why not (core/approval/overview-approval.mjs); the page repeats that and guesses nothing.
// Read and written by the browser of the person (plan-desk.js). Pure functions and HTML strings; the same file runs in the browser (window.WizardChange) and in the tests (CommonJS).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WizardChange = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** Copies of what the project knows (core/protocol/tokens.mjs, core/approval, core/connections/wizard-app.mjs, scripts/workflows/approve-pr.mjs, worker/src/desk-text.mjs); a test compares them. The first of a row is Czech, the second English. */
  const APP_ID = 6252112, BOT = 'github-actions[bot]', START = '[teamwain:start]', TAKES = '<!-- teamwain-approves v1 -->', PREVIEW = '<!-- teamwain-pr-preview -->', COMPARE = '<!-- teamwain-before-after v1 sha=', APP = '<!-- teamwain-app-file v1 sha=', OPEN = '<!-- teamwain-open-app -->', SAVES = '<!-- teamwain-app-saves v1 -->', PHONE = '<!-- teamwain-app-phone v1 -->';
  /** T202 (#1413): what the project writes about the place for trials, and the wish of the person (core/office/trial-push.mjs). */
  const PLACE = /^<!-- teamwain-trial-place v1 pr=([1-9]\d{0,8}) sha=([0-9a-f]{40}) url=(https:\/\/[a-z0-9-]+-zkouska\.[a-z0-9-]+\.workers\.dev) -->$/, TRIAL_BRANCH = 'teamwain/zkouska', WISH = ['Dejte na zkoušku tuhle verzi.', 'Put this version into the trial.'];
  /** T271: why this version is not in the trial, as the project writes it under the change (REFUSALS of core/office/trial-push.mjs). LASTING = asking again would change nothing for this version; `other` is not one, the change can be led elsewhere without a new version. */
  const REFUSED = /^<!-- teamwain-trial-no v1 pr=([1-9]\d{0,8}) sha=([0-9a-f]{40}) why=([a-z]+) -->$/, WHYS = ['read', 'tests', 'review', 'moved', 'settings', 'big', 'fork', 'other'], LASTING = ['settings', 'big', 'fork'];
  const HEADS = Object.freeze({ review: ['## RECENZE', '## REVIEW'], approved: ['## RECENZE — schváleno', '## REVIEW — approved'], ok: ['## RECENZE — OK', '## REVIEW — OK'], fix: ['## RECENZE — oprav', '## REVIEW — changes requested'],
    person: ['## RECENZE — riziko B, review dělá Chat', '## REVIEW — risk B, Chat does the review'], yours: ['## RECENZE — riziko B, čeká na vás', '## REVIEW — risk B, waits for you'], chat: ['## RECENZE — potřebuje Chat', '## REVIEW — needs Chat'], wait: ['## RECENZE — čeká na review-sha', '## REVIEW — waiting for review-sha'], report: ['## REPORT pro Chat', '## REPORT for Chat'] });
  const HELP = ['needs-human', 'needs-chat'], TRIED = 'opravar-2'; // starter pr-repair.json: the change waits for a person; both repairs are used up, so nobody would take another return
  const WORDS = [{ approved: '✅ Schváleno v přehledu Teamwainu', fix: 'Člověk v přehledu píše:' }, { approved: '✅ Approved in the Teamwain overview', fix: 'The person writes in the overview:' }];
  const FOR_YOU = /^(?:#{2,4}\s+|\*\*)(?:Pro tebe|For you|Für dich)(?::?\*\*:?|:)?\s*/i;
  /** The project answers within its 15 minutes or not at all. */
  const SILENT_MS = 15 * 60 * 1000, BUILT_MS = 15 * 60 * 1000, FOR_YOU_MAX = 1200, SAID_MAX = 400, NOTE_MAX = 500, UNPROVED_MAX = 200, UNPROVED_SHOWN = 3, UNPROVED = /neověřeno|not verified|nicht geprüft/i;
  const STATES = ['ready', 'sent', 'help', 'sensitive', 'fixing', 'checking']; // in the order in which they matter to the person

  const lines = (text) => String(text == null ? '' : text).replace(/\r\n?/g, '\n');
  const begins = (c, key) => HEADS[key].some((h) => lines(c.body).startsWith(h) && !/^[\p{L}\p{N}]/u.test(lines(c.body).slice(h.length)));
  const shaOf = (c) => /<!-- (?:recenzent|chat-ok):([0-9a-f]{40}) -->/.exec(lines(c.body))?.[1] || '';
  /** No verdict of its own, for the project neither (core/ui/pulpit.mjs reviewState): the one before it holds. "Waits" is about a label, an OK counts only with its own mark, and an approval that somebody edited since is none (T267, isEdited in core/approval/team.mjs). */
  const edited = (c) => typeof c.created_at !== 'string' || !c.created_at || c.updated_at !== c.created_at;
  const silent = (c) => begins(c, 'wait') || ((begins(c, 'approved') || begins(c, 'ok')) && edited(c)) || (begins(c, 'ok') && !/<!-- chat-ok:[0-9a-f]{40} -->/.test(lines(c.body)));
  const byBot = (c) => !!c.user && c.user.login === BOT && c.user.type === 'Bot';
  const byApp = (c) => !!c.performed_via_github_app && c.performed_via_github_app.id === APP_ID;

  /** The part "For you" of a report: one paragraph behind its heading, or behind the bold words on the same line. '' = there is none. */
  function forYouOf(text) {
    const all = lines(text).split('\n'), at = all.findIndex((l) => FOR_YOU.test(l));
    if (at < 0) return '';
    const rest = [all[at].replace(FOR_YOU, ''), ...all.slice(at + 1)], from = rest.findIndex((l) => l.trim());
    if (from < 0) return '';
    const length = rest.slice(from).findIndex((l) => !l.trim() || /^(?:#{1,6}\s|---\s*$|<!--)/.test(l));
    return rest.slice(from, length < 0 ? undefined : from + length).join('\n').trim().slice(0, FOR_YOU_MAX);
  }
  const bare = (line) => line.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*`]/g, '');

  /** Does the project say that it merges what is approved here? The installation says so under the issue it was started by. */
  const isStart = (i) => !i.pull_request && String(i.title || '').startsWith(START);
  const takes = (comments) => comments.some((c) => byBot(c) && lines(c.body).split('\n').includes(TAKES));
  /** The page where the app can be tried with this change in it: only the address the project itself makes on GitHub Pages. */
  function previewOf(comments, number) {
    const c = comments.find((x) => byBot(x) && lines(x.body).startsWith(PREVIEW)), url = c && /https:\/\/[a-z0-9-]+\.github\.io\/[\w./-]+/i.exec(c.body)?.[0];
    return url && url.includes(`/preview/pr-${number}/`) && !url.includes('..') ? url : '';
  }

  /** The first link to a file saved by a run of this very project, or ''. */
  function fileIn(text, repo) {
    const url = /\]\((https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/actions\/runs\/\d{1,20}\/artifacts\/\d{1,20})\)/.exec(text) || [];
    return url[1] && url[2].toLowerCase() === String(repo || '').toLowerCase() ? url[1] : '';
  }
  /** A file of exactly this version, saved by a run of this very project: the comment of the project says in front of the link which version it shows. `mark` = COMPARE (T185: the page "before and after") or APP (T229: the app of a private project without Pages). Known limit: any workflow of the project could write such a comment; a change of a workflow is risk B. '' = there is none, and the card looks as without it. */
  function savedOf(mark, comments, sha, repo) {
    const c = comments.find((x) => byBot(x) && lines(x.body).startsWith(PREVIEW)), all = c ? lines(c.body).split('\n') : [], at = all.indexOf(`${mark}${sha} -->`);
    return sha && at > 0 ? fileIn(all[at + 1] || '', repo) : '';
  }
  const openedBy = (comments) => comments.filter((x) => byBot(x) && lines(x.body).split('\n')[0] === OPEN).pop();
  /** CH42: the finished app, from the comment the project writes under a merged change: a file saved by a run of this very project. '' = the project says there is no such link, null = it has written nothing yet. */
  function openOf(comments, repo) {
    const c = openedBy(comments); if (!c) return null;
    return fileIn(lines(c.body), repo);
  }
  /** CH43: does that link lead to the page that saves the app on the computer? A project of an older version links to the app itself, which is only for trying out. */
  const keeps = (comments) => { const c = openedBy(comments); return !!c && lines(c.body).split('\n')[1] === SAVES; };
  /** …and does the project have what a permanent address needs? Then the way to the phone is shown. */
  const phones = (comments) => keeps(comments) && lines(openedBy(comments).body).split('\n')[2] === PHONE;
  /** Did the project save the app of this change as a file? Then it will write the link after the merge too; a project with an address of its own never does. */
  const savesApp = (comments) => comments.some((x) => byBot(x) && lines(x.body).startsWith(PREVIEW) && lines(x.body).includes(`\n${APP}`));
  /** T202: what one comment says is in the trial, or null. Only the robot of the project writes it, and one that somebody has edited since says only that something was sent there (T259): an older mark must not come alive again. */
  function placeOf(c) {
    const line = byBot(c) ? lines(c.body).split('\n')[0] : '', m = PLACE.exec(line);
    if (line.startsWith('<!-- teamwain-trial-place v1 ') && c.created_at !== c.updated_at) return { number: 0, sha: '', url: '', id: c.id, at: c.created_at };
    return m ? { number: Number(m[1]), sha: m[2], url: m[3], id: c.id, at: c.created_at } : null;
  }
  const newest = (comments) => comments.map(placeOf).filter(Boolean).sort((a, b) => a.id - b.id).pop() || null;
  /** T271: the last "no" of the project to exactly this version, or null. One that somebody has edited since is none. */
  function refusedOf(p, comments) {
    return comments.map((c) => { const m = byBot(c) && !edited(c) && REFUSED.exec(lines(c.body).split('\n')[0]); return m && Number(m[1]) === p.number && m[2] === p.sha && WHYS.includes(m[3]) ? { why: m[3], id: c.id, at: c.created_at } : null; }).filter(Boolean).sort((a, b) => a.id - b.id).pop() || null;
  }
  /** Its sentence, while nothing newer speaks: neither the link, nor a wish that still waits, nor a later mark that this version did get there. */
  function whyOf(p, trial, comments) {
    const no = refusedOf(p, comments); if (!no || !['other', 'unsure'].includes(trial)) return '';
    return comments.map(placeOf).some((x) => x && x.sha === p.sha && x.id > no.id) ? '' : no.why;
  }
  /** What the card says about the trial: '' = the project has none, its address = exactly this version was sent there and nothing after it, 'asked' = the person wants it there, 'unsure' = it was sent there, but what is there now cannot be read from here, 'other' = something else is there. 'unknown' (T271, plan-desk.js) = it could not be found out.
   * `place` = the newest mark of the whole project; `sure` = nothing newer can have been missed; `held` = what the branch of the trials holds now ('' = not seen with this access). The mark alone is not enough (T259): the branch moves first, and the mark of the newer version comes later or not at all. */
  function trialOf(p, { place, sure, held, comments, theirs, now }) {
    const no = refusedOf(p, comments), after = Math.max(place ? place.id : 0, no ? no.id : 0); if (!after) return '';
    const own = sure && place && place.number === p.number && place.sha === p.sha;
    if (own && held === p.sha) return place.url;
    const wish = comments.filter((c) => byApp(c) && theirs(c) && lines(c.body).split('\n')[0] === wishMark(p)).pop();
    return wish && wish.id > after && now - Date.parse(wish.created_at) < SILENT_MS ? 'asked' : own && !held ? 'unsure' : 'other';
  }
  /** T259: this version was sent there so long ago that its build has either ended or failed. Said also where the branch cannot be read (a private project): there the link is on GitHub. */
  const lateOf = (place, trial, now) => (/^https:/.test(trial) || trial === 'unsure') && now - Date.parse(place.at) >= BUILT_MS;
  const cellsOf = (l) => l.replace(/\\\|/g, '/').split('|').map((x) => x.trim()).filter(Boolean);
  /** The result is the first cell that BEGINS with a mark or (behind the name of the row) with "not verified"; a mark further in the text decides nothing. No such cell = the row stays: the person rather sees one more. */
  function settled(cells) {
    const from = cells.map((x) => x.replace(/^[\s*_`„“"]+/, '')), result = from.find((x, i) => /^[✅❌⚠]/u.test(x) || (i > 0 && x.search(UNPROVED) === 0));
    return /^[✅❌]/u.test(result || '');
  }
  const MARKED = /\((?:test|obrázek[^)]*|picture[^)]*|image[^)]*|Bild[^)]*|vyzkouší[^)]*|[^)]*(?:person|human|Mensch)[^)]*)\)/giu, VERDICT = /[„“"]?(?:neověřeno|not verified|nicht geprüft)[“”"]?\s*[:–—-]?\s*/giu;
  const CODE = /^(?:(?:[Kk]ritérium|[Cc]riterion|[Kk]riterium)\s+)?(?:(?:#|K|AC)\d{1,2}[.):]?|\d{1,2}(?:[a-z](?!\p{L})|(?:\.\d{1,2})+)[.):]?|\d{1,2}[.)]|\d{1,2}(?=\s+\p{Lu}|$))\s*/u;
  const BY_HAND = /^(?:vyzkouší (?:to )?člověk|a person (?:tries|checks)(?: it)?|(?:probiert|prüft) (?:es )?ein Mensch)\.?$/iu;
  const tidy = (x) => x.replace(/^[\s·,;:.—–-]+|[\s·,;:—–-]+$/gu, '').replace(CODE, '').trim();
  /** One row for the person, never with its number, mark or verdict: the question of the review and, under it (after a line break), why it asks; without a question the name of the criterion and why it was not verified. Reviews written before the question was asked for read well too. */
  function askedOf(cells, plain) {
    const [name = '', ...rest] = cells.flatMap((x) => x.replace(/[⚠✅❌]\uFE0F?/gu, '').replace(MARKED, '').split(VERDICT)).map(tidy).filter((x) => x && !BY_HAND.test(x));
    const asked = [], why = [];
    for (const sentence of (rest.length ? rest : [name]).flatMap((x) => x.split(/(?<=[.!?])\s+/))) {
      if (!sentence.endsWith('?')) { why.push(sentence); continue; }
      const at = sentence.lastIndexOf(': ');
      if (at >= 0) why.push(sentence.slice(0, at));
      asked.push(tidy(sentence.slice(at < 0 ? 0 : at + 2)));
    }
    if (!asked.length) return plain(rest.length ? `${name}${/[?!.]$/.test(name) ? '' : ':'} ${why.join(' ')}` : name || cells.join(' · '), UNPROVED_MAX);
    return [asked.join(' '), why.join(' ')].map((x) => plain(x, UNPROVED_MAX)).filter(Boolean).join('\n');
  }
  /** T185: the lines of the table of the review that say "not verified", as what to try, without its heading (the line above `|---|`); every line, the card shows the first ones and says how many there are. */
  const unprovedOf = (review, plain) => lines(review.body).split('\n').filter((l, i, all) => /^\s*\|.*\|\s*$/.test(l) && UNPROVED.test(l) && !/^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/.test(all[i + 1] || '') && !settled(cellsOf(l)))
    .map((l) => askedOf(cellsOf(bare(l)), plain)).filter(Boolean);

  /**
   * How far one finished step is. `o`: issue = the change as the list of GitHub gives it, comments = all under it, head = its newest version ('' = not seen with this access), repo = 'owner/name', able = the project takes an approval from here, me, theirs(c) = written by somebody of the project,
   * plain(text, max), now. null = nothing can be said or done here, the page leads to GitHub as before.
   */
  function read(o) {
    const { issue, comments, me, plain } = o, on = (issue.labels || []).map((l) => (l && l.name) || l), theirs = comments.filter(o.theirs), reviews = theirs.filter((c) => begins(c, 'review') && shaOf(c)), review = reviews.filter((c) => !silent(c)).pop(), at = theirs.indexOf(review);
    const part = { number: issue.number, url: issue.html_url || '', sha: review ? shaOf(review) : '', lang: review && lines(review.body).startsWith(HEADS.review[1]) ? 1 : 0, text: [], app: previewOf(comments, issue.number), said: '', back: false, state: 'checking' };
    if (HELP.some((l) => on.includes(l))) return Object.assign(part, { state: 'help' });
    const fixing = !!review && begins(review, 'fix') && shaOf(reviews[reviews.length - 1]) === part.sha && (!o.head || o.head === part.sha); // CH24: returned = Claude repairs it; so also in a project that takes no approval from here
    if (!o.able) return fixing ? Object.assign(part, { state: 'fixing' }) : null;
    if (!review || shaOf(reviews[reviews.length - 1]) !== part.sha || (o.head && o.head !== part.sha)) return part;
    if (begins(review, 'chat')) return Object.assign(part, { state: 'help' });
    if (fixing) return Object.assign(part, { state: 'fixing' });
    if (begins(review, 'person') || begins(review, 'yours')) return Object.assign(part, { state: 'sensitive', text: forYouOf(review.body).split('\n').map((l) => plain(bare(l), FOR_YOU_MAX)).filter(Boolean) }); // CH30: what was checked and what to confirm, in the words of the review
    if (!begins(review, 'approved') && !begins(review, 'ok')) return part;
    // what the report in front of this very review says; a repair writes a report without it, then the one before counts
    const words = theirs.slice(0, at).filter((c) => begins(c, 'report')).map((c) => forYouOf(c.body)).filter(Boolean).pop() || '';
    Object.assign(part, { state: 'ready', text: words.split('\n').map((l) => plain(bare(l), FOR_YOU_MAX)).filter(Boolean), back: review.user.login === me && !on.includes(TRIED), app: part.app || savedOf(APP, comments, part.sha, o.repo), compare: savedOf(COMPARE, comments, part.sha, o.repo), unproved: unprovedOf(review, plain) });
    const mark = markOf(part), sent = comments.filter((c) => byApp(c) && o.theirs(c) && lines(c.body).split('\n')[0] === mark).pop();
    if (!sent) return part;
    const answer = comments.find((c) => byBot(c) && lines(c.body).startsWith(`<!-- teamwain-overview-answer v1 comment=${sent.id} -->`));
    if (answer) return Object.assign(part, { said: plain(bare(lines(answer.body).split('\n').slice(1).join(' ')), SAID_MAX) });
    return Object.assign(part, o.now - Date.parse(sent.created_at) < SILENT_MS ? { state: 'sent' } : { silent: true });
  }
  const pick = (parts) => parts.slice().sort((a, b) => STATES.indexOf(a.state) - STATES.indexOf(b.state))[0] || null;
  const valid = (p) => !p || (STATES.includes(p.state) && Number.isSafeInteger(p.number) && Array.isArray(p.text) && p.text.every((x) => typeof x === 'string') && ['sha', 'url', 'app', 'said'].every((k) => typeof p[k] === 'string') && ['compare', 'trial'].every((k) => p[k] === undefined || typeof p[k] === 'string') && ['trialLate', 'trialUnsent'].every((k) => p[k] === undefined || typeof p[k] === 'boolean') && (!p.trialWhy || WHYS.includes(p.trialWhy)) && (p.unproved === undefined || (Array.isArray(p.unproved) && p.unproved.every((x) => typeof x === 'string'))));
  const linkOf = (p) => (/^https:/.test(p.trial || '') ? p.trial : ''); // T202: the link to the trial; that something else is there is no part of the answer
  const canPut = (p) => ['other', 'unsure'].includes(p.trial) && !LASTING.includes(p.trialWhy); // T259: also where nobody can tell from here what is there now: else the person could never ask for it
  /** Is it still what the person decides about: the same version, ready by its review, the same words and open points? A link to the app, its preview or "before and after" that came or changed for this version changes none of that. A trial link nobody has seen still asks again (T259). */
  const seen = (p) => JSON.stringify([p.number, p.sha, p.text, p.unproved || []]);
  const same = (now, shown) => now.state === 'ready' && seen(now) === seen(shown) && ['', linkOf(shown)].includes(linkOf(now));

  // ---- what is written ----
  const markOf = (p) => `<!-- teamwain-overview-approve v1 pr=${p.number} sha=${p.sha} -->`;
  const approveBody = (p) => `${markOf(p)}\n${WORDS[p.lang].approved}`;
  const wishMark = (p) => `<!-- teamwain-trial v1 pr=${p.number} sha=${p.sha} -->`;
  const wishBody = (p) => `${wishMark(p)}\n${WISH[p.lang]}`;
  /** A block nothing inside can close; our marks in it are broken up. The shape the repairing AI takes as its work. */
  function returnBody(p, note) {
    const text = lines(note).trim().slice(0, NOTE_MAX).replaceAll('<!--', '<!- -'), bar = '`'.repeat(Math.max(2, ...(text.match(/`+/g) || []).map((run) => run.length)) + 1);
    return `${HEADS.fix[p.lang]}\n\n1. ❌ ${WORDS[p.lang].fix}\n\n${bar}text\n${text}\n${bar}\n\n<!-- recenzent:${p.sha} -->`;
  }

  // ---- the page ----
  const TITLES = { ready: 'building.steps.ready.title', checking: 'building.change.checking', fixing: 'building.change.fixing', sent: 'building.change.sent', sensitive: 'building.steps.ready.title', help: 'building.steps.stuck.title' };
  const LEADS = { ready: 'building.change.lead', checking: 'building.steps.ready.text', fixing: 'building.change.fixing.text', sent: 'building.change.sent.text', sensitive: 'building.change.sensitive', help: 'building.steps.stuck.text' };
  /** `first` = the change is the whole first version of a new app: it is finished, no next step follows. */
  const title = (p) => (p.first && ['ready', 'sensitive'].includes(p.state) ? 'building.change.first.title' : TITLES[p.state]), lead = (p) => (p.first && p.state === 'ready' ? 'building.change.first.lead' : LEADS[p.state]);

  /** T202: the trial above the answer: a link only for exactly this version, else the way to get it there. When its build ends is not known here, so it is not claimed. */
  function trialCard(p, o) {
    const { esc, tr } = o, hint = (key) => `<p class="hint">${esc(tr(key))}</p>`, url = linkOf(p), late = p.trialLate ? hint('building.change.trial.late') : '', put = o.again || !canPut(p) ? '' : `<button type="button" class="btn" data-action="change-try"${o.busy ? ' disabled' : ''}>${esc(tr('building.change.trial.put'))}</button>`; if (!p.trial) return '';
    if (url) return `<div id="change-trial"><div class="row">${o.link(url, 'btn', tr('building.change.trial'))}</div>${hint('building.change.trial.wait')}${late}</div>`;
    if (p.trial === 'unknown') return `<div id="change-trial">${hint('building.change.trial.unknown')}${p.trialUnsent ? hint('building.change.trial.unsent') : ''}</div>`;
    if (p.trialWhy) return `<div id="change-trial">${hint(`building.change.trial.no.${p.trialWhy}`)}${put && `<div class="row">${put}</div>`}</div>`;
    if (p.trial === 'unsure') return `<div id="change-trial">${hint('building.change.trial.unsure')}${late}<div class="row">${o.link(o.github(p.url) || o.projectUrl, 'btn', tr('building.steps.ready.open'))}${put}</div></div>`;
    return `<div id="change-trial">${p.trial === 'asked' ? hint('building.change.trial.asked') : `${hint('building.change.trial.other')}${put && `<div class="row">${put}</div>`}`}</div>`;
  }

  /** `o` as in steps.js card, and: want = what the person has written, wantOpen, names = the finished steps as a list, changed = it is not what was shown a moment ago. */
  function card(p, o) {
    const esc = o.esc, tr = o.tr, hint = (text) => (text ? `<p class="hint" role="status">${esc(text)}</p>` : ''), row = (...parts) => (parts.some(Boolean) ? `<div class="row">${parts.join('')}</div>` : ''), off = o.busy ? ' disabled' : '', there = (cls) => o.link(o.github(p.url) || o.projectUrl, cls, tr('building.steps.ready.open'));
    const box = `<section class="card the-plan" id="steps">${o.names}${p.text.map((l) => `<p>${esc(l)}</p>`).join('')}</section>`, says = `<p class="lead">${esc(tr(lead(p)))}</p>`;
    const moved = hint(o.changed ? tr('building.change.changed') : ''); // a refused press: said right above the buttons
    if (p.state === 'help' || p.state === 'sensitive') return says + box + hint(o.said) + moved + row(there('btn main'), o.again);
    if (p.state !== 'ready') return says + box + hint(o.said) + moved + row(o.again, p.state === 'sent' ? '' : there('btn')); // nobody may ever come back to a step that is being checked or corrected: the way to it stays
    const no = p.said ? tr('building.change.no', { text: p.said }) : p.silent ? tr('building.change.silent') : '', app = p.app ? o.link(p.app, 'btn', tr('building.change.app')) : '', compare = p.compare ? o.link(p.compare, 'btn', tr('building.change.compare')) : '', open = p.unproved || [];
    const unproved = open.length ? `<div id="change-unproved"><p>${esc(tr('building.change.unproved', { count: open.length }))}</p><ul>${open.slice(0, UNPROVED_SHOWN).map((x) => { const [what, why] = x.split('\n'); return `<li>${esc(tr('building.change.try', { what }))}${why ? `<br><small class="hint">${esc(why)}</small>` : ''}</li>`; }).join('')}</ul></div>` : '', above = compare || unproved; // without them the card is as it always was
    return says + box + (above ? row(app, compare) + unproved : '') + trialCard(p, o) + hint(o.changed ? '' : no) + hint(o.said) + (o.again && (p.back || String(o.want || '').trim()) ? `<p class="hint" role="note" id="plan-copy"${String(o.want || '').trim() ? '' : ' hidden'}>${esc(tr('building.plan.copyFirst'))}</p>` : '') + moved + row(o.again || `<button type="button" class="btn main" data-action="change-yes"${off}>${esc(tr('building.change.yes'))}</button>`, above ? '' : app, no || !p.back ? there('btn') : '')
      + (p.back || String(o.want || '').trim() ? `<details class="help" id="change-no"${o.wantOpen ? ' open' : ''}><summary class="link">${esc(tr('building.plan.no'))}</summary><div class="field"><label for="change-note">${esc(tr('building.plan.how'))}</label><textarea id="change-note" rows="3" maxlength="${NOTE_MAX}">${esc(o.want || '')}</textarea></div>`
        + (p.back ? `<div class="row"><button type="button" class="btn" data-action="change-send"${o.busy || o.again ? ' disabled' : ''}>${esc(tr('building.plan.send'))}</button></div></details>` : `</details>${hint(tr('building.change.elsewhere'))}`) : hint(tr('building.change.elsewhere'))); // T215: what is written can always be seen, copied and deleted, also once it cannot be sent from here
  }

  return { APP_ID, BOT, START, TAKES, PREVIEW, COMPARE, APP, OPEN, SAVES, PHONE, openOf, keeps, phones, savesApp, HEADS, HELP, TRIED, SILENT_MS, NOTE_MAX, forYouOf, isStart, takes, previewOf, savedOf, read, pick, valid, same, approveBody, returnBody, wishBody, TRIAL_BRANCH, placeOf, newest, WHYS, refusedOf, whyOf, trialOf, lateOf, canPut, title, lead, card };
});

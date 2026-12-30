// wizard/js/predat.js — "Hand over to the AI" (T73h, #843; its two screens T73f, #844): the approved text of the page for a file, or a wish in plain words, goes from the browser of the person straight to their project on GitHub.
// Our server only lends a narrow access (one project, issues only) and takes it back. It never gets the text, not even when the sending fails: then the person tries again.
// The access lives in one variable of one call: never in storage, an address, the page or an error. Everything is behind `handover` of config.json (off unless exactly `true`).
// Opened by app.js (createScreens). The same file runs in the browser (window.WizardHandOver) and in the tests (CommonJS).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WizardHandOver = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const GITHUB = 'https://api.github.com'; // the only address of the policy of the page besides our server
  const LABEL = 'teamwain:idea'; // IDEA_LABEL of core/human/constants.mjs (a test compares them)
  const REPO = /^(?!\.{1,2}\/)[\w.-]+\/(?!\.{1,2}$)[\w.-]+$/;
  const FENCE_MIN = 3;
  const LIMIT_MS = 20000; // the longest wait for one answer, so a silent server never leaves the access lying around
  const SETTLE_MS = 20000, LOOK_MS = 1000; // T100c: how long GitHub may still be writing an idea of a page that was loaded again in the middle, and how often it is looked for
  const WISH_MAX = 4000;
  const SAID = ['file.text.idea', 'file.text.use', 'file.text.pain'];
  const mark = (id) => `<!-- teamwain-handover v1 ${id} -->`;
  const filesMark = (n) => `<!-- teamwain-files v1 ${n} -->`; // T100g (#1121): more files than one = the AI asks how they belong together before it builds (core/connections/state.mjs reads it)

  /** A block nothing inside can close: longer than any row of backticks in the text. Mentions, links and hidden comments in it stay plain text. */
  function fence(text) {
    const longest = Math.max(FENCE_MIN - 1, ...(text.match(/`+/g) || []).map((run) => run.length));
    const bar = '`'.repeat(longest + 1);
    return `${bar}text\n${text}\n${bar}`;
  }

  /**
   * The words of the person and the description. soubor.js (composeText) puts the answers first, each in one line, then an empty line:
   * the first empty line always ends the words of the person, everything after it is data of the file.
   */
  function splitText(text, tr) {
    if (!SAID.some((k) => text.startsWith(tr(k, { text: '' }).trim()))) return { said: '', description: text };
    const at = text.indexOf('\n\n');
    return at < 0 ? { said: text, description: '' } : { said: text.slice(0, at), description: text.slice(at + 2) };
  }

  /** `said` (T100c) = the words of the person came apart from the text, nothing has to be looked for in it. Title, text and label of the idea. The title is ours: nothing of the file gets into it. `tr` = our words in the language of the project, `pageTr` = in the one the page for a file wrote in (T89g). `later` (T147) = the first task of an app that gets its shared data at the end: the AI is told not to build them. `plain` = a wish without a file: all of it are words of the person, there is no record of a consent. */
  function ideaIssue({ text, consent, plain, files, later, said: words }, id, tr, pageTr = tr) {
    const { said, description } = plain ? { said: text, description: '' } : words === undefined ? splitText(text, pageTr) : { said: words, description: text };
    const parts = plain ? [mark(id)] : [mark(id), filesMark(files > 1 ? files : 1)]; // also one: a second file added later on GitHub makes two
    if (said) parts.push(`**${tr('handover.said')}**`, fence(said));
    if (later) parts.push(tr('handover.later'));
    if (description) parts.push(`**${tr('handover.data')}**`, tr('handover.data.note'), fence(description));
    if (consent) parts.push(`**${tr('handover.consent')}**`, fence([consent.at, ...consent.items.map((i) => `${i.topic} v${i.version}: ${i.text}`)].join('\n')));
    return { title: plain ? tr('handover.title.wish') : tr('handover.title'), body: `${parts.join('\n\n')}\n`, labels: [LABEL] };
  }

  function failure(status) { const e = new Error('hand over'); e.status = status; return e; }

  /** Runs `call(signal)` and aborts it after `ms`. */
  async function limited(ms, call) {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), ms);
    try { return await call(stop.signal); } finally { clearTimeout(timer); }
  }

  /** One call to GitHub. Never follows a redirect: the access must not travel to another address. */
  async function github(doFetch, token, method, path, body, signal) {
    const res = await doFetch(GITHUB + path, {
      method, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', redirect: 'error', signal,
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) },
      ...(body && { body: JSON.stringify(body) }),
    });
    if (!res.ok) throw Object.assign(failure(0), { github: res.status }); // the status of GitHub says nothing about the sign-in to the wizard, so it stands beside
    return res.json();
  }

  /** Gives the access back; a second try, then it runs out by itself. Never throws: the idea is already in the project, or the person sees the first error. */
  async function giveBack(api, repo, token, ms) {
    for (let i = 0; i < 2; i++) {
      try { await limited(ms, (signal) => api.endHandover(repo, token, signal)); return; } catch { /* tried once more */ }
    }
  }

  /** One piece of work with the lent access: `work(toGitHub)`, where `toGitHub(method, path, body)`. The access is given back whatever happens, also when the page is being closed. `o`: api, ref (the project), privateOnly, changes (CH13: 'read' | 'write', also the changes of the project), fetch, limitMs, page. `work` gets as its second value what our server said about the access: changes: false = it does not reach the changes, old = the server is older than this page and lent the issues only (of a public project that is enough), accept = where the person can agree to that. */
  async function borrow(o, work) {
    const ms = o.limitMs || LIMIT_MS, doFetch = o.fetch || fetch.bind(globalThis), page = o.page || (typeof window === 'undefined' ? null : window);
    const ask = (changes) => limited(ms, (signal) => o.api.handover(o.ref, signal, o.privateOnly, changes));
    const { token, ...lent } = await ask(o.changes).catch(async (e) => { if (!o.changes || !e || e.status !== 400 || e.code !== 'unknown-field') throw e; return { ...await ask(), changes: false, old: true }; }); // a server older than this page does not know the word: once more without it
    const leaving = () => { o.api.endHandover(o.ref, token).catch(() => {}); }; // the page is being closed: `finally` below would not run any more
    if (page) page.addEventListener('pagehide', leaving);
    try { return await work((method, path, body) => limited(ms, (signal) => github(doFetch, token, method, path, body, signal)), lent); } finally {
      await giveBack(o.api, o.ref, token, ms);
      if (page) page.removeEventListener('pagehide', leaving);
    }
  }

  /**
   * `send(approved)` -> resolves once the idea is in the project. The same text while it runs and after it succeeded is the same call: two taps, one idea.
   * The time of the consent does not count: approving the same text again is not another idea.
   * `approved.id` (T100c) = the text has an id of its own that outlives this page: an earlier page or another tab may have sent it, so the project is looked at first.
   * `approved.noted(time)` = told right before the idea is sent, 0 = GitHub refused it; `approved.sentAt` = that time from an earlier page: the idea is looked for until SETTLE_MS since then, not sent at once.
   * Another text waits for the one before it and is an idea of its own; every text keeps its own job, so coming back to an earlier one does not send it again. `o`: api (WizardApi), repo ('owner/name'), tr(key, vars), pageTr (see ideaIssue), fetch, newId, limitMs, page (where `pagehide` fires).
   */
  function createSender(o) {
    const newId = o.newId || (() => crypto.randomUUID());
    const jobs = new Map(); // in memory only: { id, issue, tried, done, run }
    let last = null;

    /** The issue is made at once: the language of the wizard may change before it is sent. */
    function jobOf(approved) { const id = approved.id || newId(); return { id, issue: ideaIssue(approved, id, o.tr, o.pageTr), tried: false, done: false, run: null }; }

    async function deliver(approved, mine) {
      if (o.api.demo) return;
      if (!REPO.test(o.repo)) throw failure(0);
      // `privateOnly`: a description of a file only into a private project: asked again right here, the project may have been switched since the page opened
      await borrow({ api: o.api, ref: o.repo, privateOnly: !approved.plain, fetch: o.fetch, limitMs: o.limitMs, page: o.page }, async (toGitHub) => {
        const path = `/repos/${o.repo}/issues`;
        // an answer that got lost: the idea may be there already
        const there = async () => (await toGitHub('GET', `${path}?state=all&per_page=100`)).some((i) => String(i.body || '').startsWith(mark(mine.id)));
        const age = () => Date.now() - approved.sentAt, note = approved.noted || (() => {});
        if ((mine.tried || approved.id) && await there()) return;
        while (approved.sentAt && age() >= 0 && age() < SETTLE_MS) {
          await new Promise((ok) => { setTimeout(ok, LOOK_MS); });
          if (await there()) return;
        }
        mine.tried = true;
        note(Date.now());
        try { await toGitHub('POST', path, mine.issue); } catch (e) { if (e.status === 0) note(0); throw e; } // an answer of GitHub is certain, silence is not
      });
    }

    return function send(approved) {
      const key = JSON.stringify([approved.id, approved.text, approved.consent && approved.consent.items]);
      if (!jobs.has(key)) jobs.set(key, jobOf(approved));
      const mine = jobs.get(key);
      if (!mine.run) {
        mine.run = Promise.resolve(last).catch(() => {}).then(() => deliver(approved, mine)).then(() => { mine.done = true; }, (e) => {
          e.unsure = [...jobs.values()].some((j) => j.tried && !j.done); // something was on its way to GitHub and nobody knows whether it arrived
          throw e;
        });
        last = mine.run;
        mine.run.catch(() => { mine.run = null; });
      }
      return mine.run;
    };
  }

  /** The sentence for a failure: what the person can do about it. */
  function problemKey(e) {
    if (e && e.status === 401) return e.unsure ? 'handover.error.unsure' : 'handover.error.signin'; // a new sign-in loads the page again, so a second try could not find the first one
    if (e && e.status === 409 && e.code === 'app-not-installed') return 'handover.error.app';
    if (e && e.status === 409 && e.code === 'project-public') return 'handover.error.public';
    return 'handover.error';
  }

  /** When the AI starts, from the hours the person chose (T50h: `from` > `to` = over midnight). Not known (they came back later, or the last of the hours) = the general sentence, never a promise. */
  function whenKey(hours, now) {
    const h = now.getHours();
    if (hours === 'always') return 'handover.when.hour';
    if (!hours || h === hours.to - 1) return 'handover.when.usual';
    const inside = hours.from < hours.to ? h >= hours.from && h < hours.to : h >= hours.from || h < hours.to;
    return inside ? 'handover.when.hour' : 'handover.when.morning';
  }

  /** What happened to the text, in sentences: sending, done, or a problem with "try again" (an expired sign-in: a link to sign in, and to the project when the text may be there already). `go(approved)` sends. `o`: tr, send, repo, loginUrl, when() -> key, hours() -> { from } for its text, ready() -> is the AI connected, onDone, onWrong(key) = the problem that is on the page now, '' = none (T136: the help knows what the person sees). */
  function reporter(doc, o) {
    const status = doc.createElement('p'), failed = doc.createElement('div'), problem = doc.createElement('p');
    const retry = doc.createElement('p'), again = doc.createElement('button'), signin = doc.createElement('p'), link = doc.createElement('a');
    const look = doc.createElement('p'), project = doc.createElement('a');
    status.setAttribute('role', 'status');
    problem.setAttribute('role', 'alert');
    problem.className = 'problem';
    again.type = 'button'; again.className = 'btn';
    again.textContent = o.tr('handover.retry');
    link.textContent = o.tr('handover.signin');
    if (o.loginUrl) link.setAttribute('href', o.loginUrl);
    project.className = 'btn main';
    project.textContent = o.tr('handover.look');
    for (const [k, v] of Object.entries({ href: REPO.test(o.repo) ? `https://github.com/${o.repo}/issues` : '#', target: '_blank', rel: 'noopener noreferrer' })) project.setAttribute(k, v);
    retry.append(again);
    look.append(project);
    signin.append(link);
    failed.append(problem, retry, look, signin);
    let approved = null, turn = 0;
    // the plain blocks are hidden, not the buttons: the look of buttons is stronger than `hidden`
    const show = (said, wrong) => {
      const unsure = wrong === 'handover.error.unsure', expired = (unsure || wrong === 'handover.error.signin') && !!o.loginUrl;
      link.className = unsure ? 'btn' : 'btn main'; // first look, then sign in
      status.textContent = said; problem.textContent = wrong && o.tr(wrong);
      failed.hidden = !wrong; retry.hidden = expired; signin.hidden = !expired; look.hidden = !unsure;
      const seen = wrong ? failed : status;
      if ((said || wrong) && seen.scrollIntoView) seen.scrollIntoView({ block: 'nearest' }); // on a phone it is below the frame
    };
    const go = async (next) => {
      approved = next;
      const mine = ++turn, tell = o.onWrong || (() => {});
      show(o.tr('handover.sending'), '');
      tell('');
      let wrong = '';
      try { await o.send(approved); } catch (e) { wrong = problemKey(e); }
      if (mine !== turn) return; // a second tap or a newer text speaks for itself
      const done = () => (o.ready && !o.ready() ? o.tr('handover.done.later') : [o.tr('handover.done'), o.when && o.tr(o.when(), o.hours && o.hours())].filter(Boolean).join(' '));
      show(wrong ? '' : done(), wrong);
      tell(wrong);
      if (!wrong && o.onDone) o.onDone(next);
    };
    again.addEventListener('click', () => go(approved));
    show('', '');
    return { nodes: [status, failed], go };
  }

  /**
   * The page for a file with the sending behind it. `o` as in createSender and WizardFileFrame.mount, plus config, frame (WizardFileFrame), and optionally send (a sender that outlives this page), loginUrl, when, onDone.
   * Turned off = nothing is put on the page and `null` is returned.
   */
  function mount(box, o) {
    if (!o.config || o.config.handover !== true) return null;
    const { nodes, go } = reporter(box.ownerDocument, { ...o, send: o.send || createSender(o) });
    // the frame stays where it is, so the text is on the screen the whole time
    const close = o.frame.mount(box, { lang: o.lang, isPublic: o.isPublic, idea: o.idea, title: o.title, onApproved: go });
    box.append(...nodes);
    return () => { close(); nodes.forEach((n) => n.remove()); };
  }

  /** A wish in plain words, for a person without a file: one field and one button, the same way to the project. `langNote` = the language of the app when the project cannot say it ('' = it can), as with a file. */
  function mountWish(box, o) {
    if (!o.config || o.config.handover !== true) return null;
    const doc = box.ownerDocument;
    const { nodes, go } = reporter(doc, { ...o, send: o.send || createSender(o) });
    const label = doc.createElement('label'), field = doc.createElement('textarea'), note = doc.createElement('p'), button = doc.createElement('button');
    label.setAttribute('for', 'wish');
    label.textContent = o.tr('handover.wish.label');
    for (const [k, v] of Object.entries({ id: 'wish', rows: '5', maxlength: String(WISH_MAX), autocomplete: 'off', 'aria-describedby': 'wish-note' })) field.setAttribute(k, v);
    note.setAttribute('id', 'wish-note');
    note.className = 'hint';
    note.textContent = o.tr(o.isPublic === false ? 'handover.wish.hint' : 'handover.wish.public');
    button.type = 'button';
    button.className = 'btn main';
    button.textContent = o.tr('handover.wish.send');
    button.addEventListener('click', () => {
      const text = String(field.value || '').trim();
      if (text) go({ text: text + (o.langNote || ''), consent: null, plain: true }); else field.focus();
    });
    const all = [label, field, note, button, ...nodes];
    box.append(...all);
    return () => { all.forEach((n) => n.remove()); };
  }

  /**
   * The screens `file` and `wish` of the wizard. The sign-in ends with the installation, so it is checked BEFORE the person picks or writes anything: nothing of theirs has to be kept over a new sign-in.
   * `o`: state, config, api, tr, issueTr (the texts in the language of the project, for our words in the idea; the page for a file writes in the language of the wizard, so splitText finds the words of the person with `tr`), frame, paint(), box() -> the element of the page, hours() -> the chosen hours or null, ideaHere() -> the sentence of the idea of THIS project, langNote() -> the language of the app or '' (always '' for a project the person came back to), ready() -> is the AI connected, later() -> is a file the first task of an app without its shared data, onFile(approved) = files have got into the project, limitMs. `state.addView`: checking | signin | failed | gone | public | ready; `state.addProblem` = the key of the problem of the sending, '' = none.
   */
  function createScreens(o) {
    const { state } = o;
    const repoOf = o.repo || (() => `${state.login}/${state.project.name}`); // T101c: the owner may be a company (app.js)
    const senders = new Map(); // one per project: leaving the screen and coming back does not send the same text twice
    let close = null, visit = 0;
    const senderOf = (repo) => { if (!senders.has(repo)) senders.set(repo, createSender({ api: o.api, repo, tr: o.issueTr, pageTr: o.tr })); return senders.get(repo); };
    function leave() { visit += 1; state.addProblem = ''; if (close) close(); close = null; }
    async function enter() {
      leave();
      const mine = visit;
      const show = (view) => { if (mine === visit) { state.addView = view; o.paint(); } };
      if (!state.login || state.sessionOver) { show('signin'); return; }
      show('checking');
      try {
        const look = await limited(o.limitMs || LIMIT_MS, (signal) => o.api.lookup(o.ref ? o.ref() : state.project.name, signal)); // asks GitHub with the access of the person, so a sign-in that is over shows here
        if (mine !== visit) return;
        state.project.lookup = look;
        show(!look.exists || !look.appInstalled ? 'gone' : state.screen === 'file' && look.private !== true ? 'public' : 'ready'); // a file of the person never goes into a project anybody can read
      } catch (e) { show(e && e.status === 401 ? 'signin' : 'failed'); }
    }
    /** After every repaint: puts the page into its box, once. */
    function attach() {
      const box = close || state.addView !== 'ready' ? null : o.box();
      if (!box) return;
      const repo = repoOf(), mine = visit;
      const onWrong = (key) => { if (mine === visit && key !== state.addProblem) { state.addProblem = key; o.paint(); } }; // a late answer says nothing about the next page
      const common = {
        config: o.config, tr: o.tr, repo, ready: o.ready, send: (approved) => senderOf(repo)(state.screen === 'file' && o.later && o.later() ? { ...approved, later: true } : approved), onWrong, onDone: state.screen === 'file' ? o.onFile : undefined, loginUrl: o.config.loginUrl, hours: o.hours, when: () => whenKey(o.hours(), new Date()),
        isPublic: !(state.project.lookup && state.project.lookup.private === true), // not known = public
      };
      close = state.screen === 'wish' ? mountWish(box, { ...common, langNote: o.langNote() }) : mount(box, { ...common, frame: o.frame, lang: state.lang, idea: o.ideaHere(), title: o.tr('handover.frame') });
    }
    /** true = the page holds a file or a text of the person: a repaint would throw it away. */
    return { enter, leave, attach, live: () => close !== null };
  }

  return { GITHUB, LABEL, fence, splitText, ideaIssue, borrow, createSender, problemKey, whenKey, mount, mountWish, createScreens };
});

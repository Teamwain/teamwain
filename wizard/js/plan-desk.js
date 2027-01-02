// wizard/js/plan-desk.js — T102b (#1214): reads the plan of the app from the project and writes the answer of the person there, from their browser straight on GitHub.
// Like a hand-over of a file (predat.js): our server only lends a narrow access (one project, its issues; for the finished steps of a private one also its changes, CH13) for one look or one answer and takes it back. It gets neither the plan nor the answer.
// The access lives in one variable of one call: never in storage, an address, the page or an error. The same file runs in the browser (window.WizardPlanDesk) and in the tests (CommonJS).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./plan-text.js'), require('./predat.js'), require('./steps.js'), require('./change.js'), require('./update.js'));
  else root.WizardPlanDesk = factory(root.WizardPlanText, root.WizardHandOver, root.WizardSteps, root.WizardChange, root.WizardUpdate);
})(typeof self !== 'undefined' ? self : this, function (PT, HO, ST, CH, UP) {
  'use strict';

  const IDEAS = 3, PAGE = 100, PAGES = 5;
  /** T271: a copy of TRIALS_ON of core/office/trial.mjs (a test compares them). While it is off, a project without any trace of a trial looks as it always did, also when GitHub does not answer. */
  const TRIALS_ON = false;
  const ORDER = ['waiting', 'question', 'answered', 'done', 'none'];
  const coded = (code) => Object.assign(new Error(code), { status: 409, code });

  /** Page after page until `take(list)` says it has enough. true = everything was read or it had enough, false = there is more than we read. */
  async function pages(gh, path, take) {
    for (let page = 1; page <= PAGES; page += 1) {
      const got = await gh('GET', `${path}per_page=${PAGE}&page=${page}`);
      if (!Array.isArray(got)) return false;
      if (await take(got) || got.length < PAGE) return true;
    }
    return false;
  }
  /** Every comment, or null when there are more than we read: the newest one could be the one that matters. */
  async function commentsOf(gh, path) {
    const all = [];
    return await pages(gh, `${path}/comments?`, (got) => { all.push(...got); }) ? all : null;
  }
  /**
   * The idea whose tasks are made: the newest "done" in the comments of the project names it, and its own comments have to say the same.
   * `unsure` = there is a "done" we could not check (too much to read, or somebody else has agreed) or there is more than we read: "there is no plan" would be a guess, so the page leads to GitHub.
   * `skip` = the open ideas that are not agreed yet: what is known of them holds.
   */
  async function finished(gh, issues, me, url, skip) {
    const seen = new Set();
    let found = null, unsure = false;
    const all = await pages(gh, `${issues}/comments?sort=created&direction=desc&`, async (got) => {
      for (const c of got.filter((x) => PT.isDone(x.body))) {
        const number = Number(/\/issues\/(\d+)$/.exec(c.issue_url)?.[1]);
        if (!number || seen.has(number) || skip.includes(number)) continue;
        if (seen.size >= IDEAS) { unsure = true; return true; }
        seen.add(number);
        const comments = await commentsOf(gh, `${issues}/${number}`), s = comments && PT.stateOf(comments, me);
        if (s && s.state === 'done') { found = Object.assign({ number, comments }, s); return true; }
        if (!comments || PT.byAnother(comments, me)) unsure = true;
      }
      return false;
    });
    return found || (unsure || !all ? { state: 'unsure', url } : { state: 'none' });
  }

  /** The open idea that matters most right now: one that waits for the person comes first, then the newest. `best` = none is open; `skip` = the numbers of the open ones that are not agreed yet. */
  async function openIdeas(gh, repo, me) {
    const issues = `/repos/${repo}/issues`, got = await gh('GET', `${issues}?state=open&labels=${encodeURIComponent('teamwain:idea')}&per_page=${PAGE}`), seen = [];
    const open = (Array.isArray(got) ? got : []).filter((x) => !x.pull_request && Number.isSafeInteger(x.number));
    for (const i of open.slice(0, IDEAS)) {
      const comments = await commentsOf(gh, `${issues}/${i.number}`);
      seen.push(Object.assign({ number: i.number }, comments ? Object.assign({ comments }, PT.stateOf(comments, me, true)) : { state: 'question', url: i.html_url })); // too long to read here: GitHub shows it
    }
    const best = seen.sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || b.number - a.number)[0];
    return { best, skip: open.map((i) => i.number).filter((n) => !seen.some((s) => s.number === n && s.state === 'done')) };
  }

  // ---- T153 (#1339): the steps made from the plan ----
  const taskOf = (i) => Number(/\b(?:refs|closes|fixes)\s+#([1-9]\d{0,8})\b/i.exec(i.body || '')?.[1]);
  /** T156: does the project take an approval from this page? Its installation says so in the issue it was started by; an older project says nothing, and an approval would wait there for ever. */
  async function able(gh, repo, me) {
    const first = await gh('GET', `/repos/${repo}/issues?state=all&sort=created&direction=asc&per_page=${PAGE}`);
    for (const i of first.filter((x) => CH.isStart(x) && PT.isTheirs(x, me)).slice(-IDEAS)) if (CH.takes(await commentsOf(gh, `/repos/${repo}/issues/${i.number}`) || [])) return true;
    return false;
  }
  /**
   * T202: what is in the place for trials. The newest mark in the whole project decides: the one under this change may be old. With a mark of this change only what was written after it is read; without one the newest comments say whether the project has such a place at all.
   * `pressed` (T271) = the person wants it there, so they saw a trial: one that is not found now is `unknown`, never "no trial".
   * T259: then the branch itself is read. The access does not reach the code, so it is seen only in a public project; elsewhere the card gives no link and says why. GitHub answers 404 there too, so that never means that there is no such branch.
   */
  async function trialOf(gh, repo, me, part, comments, pressed) {
    const own = CH.newest(comments), all = [], path = `/repos/${repo}/issues/comments?`, unknown = own || CH.refusedOf(part, comments) || TRIALS_ON || pressed ? 'unknown' : '';
    try {
      let sure = true;
      if (own) sure = await pages(gh, `${path}since=${encodeURIComponent(own.at)}&sort=created&direction=asc&`, (got) => { all.push(...got); });
      else if (TRIALS_ON) await pages(gh, `${path}sort=created&direction=desc&`, (got) => { all.push(...got); return !!CH.newest(got); }); // T271: an older mark counts too; none in all these pages = no trial, a project without one may have as many comments
      else all.push(...await gh('GET', `${path}sort=created&direction=desc&per_page=${PAGE}`));
      const place = CH.newest([...comments, ...all]), now = Date.now(), ref = place && place.sha === part.sha ? await gh('GET', `/repos/${repo}/git/ref/heads/${CH.TRIAL_BRANCH}`).catch(() => null) : null, held = (ref && ref.object && ref.object.sha) || '';
      const trial = CH.trialOf(part, { place, sure, held, comments, theirs: (c) => PT.isTheirs(c, me), now }) || (pressed ? unknown : '');
      return { trial, trialWhy: CH.whyOf(part, trial, comments), trialLate: !!place && CH.lateOf(place, trial, now) };
    } catch { return { trial: unknown }; } // the trial never stands in the way of the approval
  }
  /** One change as change.js reads it. When its newest version cannot be seen, the project alone finds out that it has moved, and refuses. */
  async function partOf(gh, repo, me, issue, takes, pressed = false) {
    const comments = await commentsOf(gh, `/repos/${repo}/issues/${issue.number}`); if (!comments) return null;
    const pull = await gh('GET', `/repos/${repo}/pulls/${issue.number}`).catch(() => null), part = CH.read({ issue, comments, head: (pull && pull.head && pull.head.sha) || '', able: takes, me, repo, theirs: (c) => PT.isTheirs(c, me), plain: ST.plain, now: Date.now() });
    return part && Object.assign(part, { step: taskOf(issue) }, part.state === 'ready' ? await trialOf(gh, repo, me, part, comments, pressed) : {});
  }
  /** The changes of the finished steps: `change` = the address of the first one (one that cannot be seen with this access: the list of changes), `part` = the one that matters most to the person, null = nothing to press here, `older` = the project says it takes no approval from this page, so it is given on GitHub (T261), `blind` = the finished step could not be read, whatever the reason: the page says that, never that somebody is checking it (CH13). */
  async function changesOf(gh, repo, me, done) {
    const all = [], parts = [];
    let takes = true;
    await pages(gh, `/repos/${repo}/issues?state=open&`, (got) => { all.push(...got); });
    const pulls = done.map((step) => all.find((i) => i.pull_request && PT.isTheirs(i, me) && taskOf(i) === step.number)).filter(Boolean);
    try { takes = !pulls.length || await able(gh, repo, me); for (const p of pulls.slice(0, IDEAS)) parts.push(await partOf(gh, repo, me, p, takes)); } catch { parts.length = 0; } // the way to GitHub stays
    const part = CH.pick(parts.filter(Boolean));
    if (part && done.some((s) => s.first && s.number === part.step)) part.first = true;
    return { change: pulls.length ? pulls[0].html_url : `https://github.com/${repo}/pulls`, part, older: !takes, blind: takes && !part };
  }
  /** CH42: once all is merged, the link to the finished app: from the newest merged change of these steps. A trouble here never hides that they are finished; `soon` = it was merged a moment ago and the project has not written the link yet. */
  async function appOf(gh, repo, me, list) {
    try {
      const all = [], numbers = list.map((s) => s.number), merged = (i) => (i.pull_request && Date.parse(i.pull_request.merged_at)) || 0;
      await pages(gh, `/repos/${repo}/issues?state=closed&sort=created&direction=desc&`, (got) => { all.push(...got); return got.some((i) => i.number < Math.min(...numbers)); }); // a change is always newer than its step
      const last = all.filter((i) => merged(i) && PT.isTheirs(i, me) && numbers.includes(taskOf(i))).sort((a, b) => merged(b) - merged(a))[0]; if (!last) return {};
      const talk = await commentsOf(gh, `/repos/${repo}/issues/${last.number}`) || [], app = CH.openOf(talk, repo);
      return app ? { app, ...(CH.keeps(talk) ? { keep: true } : {}), ...(CH.phones(talk) ? { phone: true } : {}) } : app === null && CH.savesApp(talk) && Date.now() - merged(last) < ST.APP_MS ? { soon: true } : {};
    } catch { return {}; }
  }
  /** How far the steps of one idea are. Only tasks of somebody from the project; what could not be read whole is `unsure`. `sure` = the waiting ones are read once more by themselves: the list of GitHub may be late. */
  async function stepsOf(gh, repo, me, idea, sure) {
    const issues = `/repos/${repo}/issues`, all = [];
    const whole = await pages(gh, `${issues}?state=all&labels=${ST.TASK}&sort=created&direction=desc&`, (got) => { all.push(...got); return got.some((i) => i.number < idea.number); }); // a step is always newer than its idea
    if (!whole) return ST.unsure();
    const mine = (i) => !i.pull_request && Number.isSafeInteger(i.number) && ST.sourceOf(i.body) === idea.number && PT.isTheirs(i, me), found = all.filter(mine);
    if (sure) for (const [n, i] of found.entries()) if (ST.stateOf(i) === 'waiting') found[n] = await gh('GET', `${issues}/${i.number}`);
    const list = found.filter(mine).map(ST.stepOf).filter((x) => x.state).sort((a, b) => a.number - b.number), said = (idea.comments || []).filter((c) => PT.isTheirs(c, me) && PT.isDone(c.body)).pop(), done = list.filter((x) => x.state === 'review'), change = done.length ? await changesOf(gh, repo, me, done) : { change: '', part: null };
    const at = ST.groupOf(list, Date.now(), change.part);
    return { at, list, why: ST.whyOf(said && said.body), ...change, ...(at === 'done' ? await appOf(gh, repo, me, list) : {}) };
  }
  /**
   * The idea the page is about and, once it is agreed, its `steps`; the look and the press choose by the same rule. The project takes the label of an idea away once the tasks are made: then the newest "done" in the comments of the project names it.
   * An open idea that wants nothing of the person does not hide the steps of an agreed one that do.
   */
  async function find(gh, repo, me, sure) {
    const { best, skip } = await openIdeas(gh, repo, me), withSteps = async (idea) => (idea.state === 'done' ? Object.assign(idea, { steps: await stepsOf(gh, repo, me, idea, sure) }) : idea);
    if (best && !['none', 'answered'].includes(best.state)) return withSteps(best);
    const past = await withSteps(await finished(gh, `/repos/${repo}/issues`, me, `https://github.com/${repo}/issues`, skip));
    return !best || (past.steps && ST.first(past.steps)) ? past : best;
  }
  /** The notice about a new version of Teamwain; a trouble here never stands in the way of the plan. */
  const updateOf = (gh, repo) => gh('GET', `/repos/${repo}/issues?state=open&labels=${encodeURIComponent(UP.LABEL)}&per_page=${PAGE}`).then((got) => UP.read(got, repo), () => null);
  /** CH45: is the project private? A sign-in that only waits for the plan may not ask our server, GitHub says it to this access too. */
  const privateOf = (gh, repo) => gh('GET', `/repos/${repo}`).then((r) => r && r.private, () => null);
  /** What the page gets: the comments stay here. */
  async function look(gh, repo, me, lent) { const { comments, ...now } = await find(gh, repo, me); if (now.steps && now.steps.blind && lent && Number.isSafeInteger(lent.accept)) now.steps.accept = lent.accept; const [update, isPrivate] = await Promise.all([updateOf(gh, repo), privateOf(gh, repo)]); return { ...now, ...(update ? { update } : {}), ...(typeof isPrivate === 'boolean' ? { isPrivate } : {}) }; }
  /** One step from "waits" to "ready", unless it is another one by now. true = GitHub says it is ready. */
  async function letGo(gh, issues, step) {
    const now = await gh('GET', `${issues}/${step.number}`);
    if (ST.stateOf(now) !== 'waiting' || ST.textOf(now) !== step.text) throw coded('steps-changed');
    return ST.stateOf({ labels: await gh('PUT', `${issues}/${step.number}/labels`, { labels: ST.released(now) }) }) === 'ready';
  }

  /** `o`: api() = WizardApi, repo() = 'owner/name', login() = who is signed in, and for the tests fetch, limitMs, page. */
  function createDesk(o) {
    /** T156: `body`: shown = the change as the person saw it (change.js), note = what should be different ('' = they approve), trial = they want this version in the trial (T202), which approves nothing. Everything is read again first; anything else than what was shown = nothing is written and the new one comes back. */
    const answerChange = (ref, { shown, note, trial }) => {
      const api = o.api(), repo = o.repo(), me = o.login();
      if (api.demo) return api.answerChange(ref, { shown, note, trial });
      return borrow(ref, async (gh, lent) => {
        if (lent.changes === false && !lent.old) throw coded('plan-changed'); // the right is gone since: the page looks again and shows the way through GitHub
        const issue = await gh('GET', `/repos/${repo}/issues/${shown.number}`), now = issue.state === 'open' && issue.pull_request ? await partOf(gh, repo, me, issue, await able(gh, repo, me), !!trial) : null;
        if (now && shown.first) now.first = true; // the task is not read again for a press; this changes only the heading
        if (!now) throw coded('plan-changed'); // merged or thrown away meanwhile: the page looks at everything again
        if (trial && CH.same(Object.assign({}, now, { trial: '' }), Object.assign({}, shown, { trial: '' })) && !CH.canPut(now)) return { part: Object.assign(now, now.trial === 'unknown' ? { trialUnsent: true } : {}) }; // it is there already, on its way, may not go there (the card says why), or nobody can tell: then the card says that nothing was written
        if (!CH.same(now, shown) || (note && !now.back)) return { part: now, note: 'changed' };
        const made = await gh('POST', `/repos/${repo}/issues/${now.number}/comments`, { body: trial ? CH.wishBody(now) : note ? CH.returnBody(now, note) : CH.approveBody(now) });
        if (!made.performed_via_github_app || made.performed_via_github_app.id !== PT.TEAMWAIN_APP_ID) throw coded('plan-on-github'); // as with the plan: the projects take only the word that came through our app
        if (trial) return { part: Object.assign(now, { trial: 'asked', trialLate: false, trialWhy: '' }) };
        return { part: Object.assign(now, { state: note ? 'fixing' : 'sent', said: '', silent: false }) };
      }, 'write').catch((e) => { if (e && e.github === 403) throw coded('plan-changed'); throw e; }); // GitHub does not let this access to the change: the same way
    };
    const borrow = (ref, work, changes) => HO.borrow({ api: o.api(), ref, changes, fetch: o.fetch, limitMs: o.limitMs, page: o.page }, work);
    return {
      answerChange,
      plan(ref) { const api = o.api(), repo = o.repo(); return api.demo ? api.plan(ref) : borrow(ref, (gh, lent) => look(gh, repo, o.login(), lent), 'read'); },
      /** `body`: number, print (what the person saw), agree, answers, note. Rejects with the code `plan-changed` (another question by now, or somebody has answered) or `plan-on-github` (the project does not take an answer from here). */
      answerPlan(ref, body) {
        const api = o.api(), repo = o.repo();
        if (api.demo) return api.answerPlan(ref, body);
        return borrow(ref, async (gh) => {
          const { best: now } = await openIdeas(gh, repo, o.login());
          if (!now || now.state !== 'waiting' || now.number !== body.number || now.plan.print !== body.print) throw coded('plan-changed');
          const text = now.plan.answers ? PT.answerText(now.plan, body) : '';
          if (!text) throw coded('plan-on-github');
          const made = await gh('POST', `/repos/${repo}/issues/${now.number}/comments`, { body: text });
          if (!made.performed_via_github_app || made.performed_via_github_app.id !== PT.TEAMWAIN_APP_ID) throw coded('plan-on-github'); // a wizard somebody runs on their own: the projects take only the word that came through ours
          return { url: made.html_url };
        });
      },
      /**
       * T153: the yes of the person to exactly the steps they saw. `body`: number = the idea, shown = [{ number, text }]. Everything is read again first; anything else than what was shown = nothing is written and the new list comes back (`note: 'changed'`).
       * It stops at the first step that fails: `note: 'part'`, `done` of `all`, and the list as it is now. Rejects when not one step went through.
       */
      releaseSteps(ref, body) {
        const api = o.api(), repo = o.repo(), me = o.login();
        if (api.demo) return api.releaseSteps(ref, body);
        return borrow(ref, async (gh) => {
          const issues = `/repos/${repo}/issues`, idea = await find(gh, repo, me, true);
          if (idea.state !== 'done' || idea.number !== body.number) throw coded('plan-changed');
          const steps = idea.steps, mine = ST.waiting(steps), as = (more) => ({ steps: Object.assign(steps, { at: ST.groupOf(steps.list, Date.now()) }, more) });
          if (!mine.length || !ST.sameSteps(mine, body.shown)) return as({ note: 'changed' });
          let done = 0;
          for (const step of mine) {
            let went = false;
            try { went = await letGo(gh, issues, step); } catch (err) {
              if (err.code === 'steps-changed') {
                const now = await stepsOf(gh, repo, me, idea, true).catch((e) => { if (!done) throw e; return null; }); // what was written is said even when the new list cannot be read
                return now ? { steps: Object.assign(now, done ? { note: 'part', done, all: mine.length } : { note: 'changed' }) } : as({ note: 'part', done, all: mine.length });
              }
              went = await gh('GET', `${issues}/${step.number}`).then((i) => ST.stateOf(i) === 'ready', () => false); // the answer got lost: GitHub knows whether it was written
            }
            if (!went && !done) throw coded('steps-failed');
            if (!went) return as({ note: 'part', done, all: mine.length });
            Object.assign(step, { state: 'ready', since: Date.now() }); done += 1;
          }
          return as({});
        });
      },
    };
  }

  return { createDesk, TRIALS_ON };
});

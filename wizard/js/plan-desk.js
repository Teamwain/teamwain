// wizard/js/plan-desk.js — T102b (#1214): reads the plan of the app from the project and writes the answer of the person there, from their browser straight on GitHub.
// Like a hand-over of a file (predat.js): our server only lends a narrow access (one project, issues only) for one look or one answer and takes it back. It gets neither the plan nor the answer.
// The access lives in one variable of one call: never in storage, an address, the page or an error. The same file runs in the browser (window.WizardPlanDesk) and in the tests (CommonJS).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./plan-text.js'), require('./predat.js'), require('./steps.js'));
  else root.WizardPlanDesk = factory(root.WizardPlanText, root.WizardHandOver, root.WizardSteps);
})(typeof self !== 'undefined' ? self : this, function (PT, HO, ST) {
  'use strict';

  const IDEAS = 3, PAGE = 100, PAGES = 5;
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
  /** The change that belongs to a finished step, '' = it cannot be seen with this access (issues only): then the list of changes is shown. */
  async function changeOf(gh, repo, me, step) {
    const all = [];
    await pages(gh, `/repos/${repo}/issues?state=open&`, (got) => { all.push(...got); });
    const pull = all.find((i) => i.pull_request && PT.isTheirs(i, me) && Number(/\b(?:refs|closes|fixes)\s+#([1-9]\d{0,8})\b/i.exec(i.body || '')?.[1]) === step.number);
    return pull ? pull.html_url : `https://github.com/${repo}/pulls`;
  }
  /** How far the steps of one idea are. Only tasks of somebody from the project; what could not be read whole is `unsure`. `sure` = the waiting ones are read once more by themselves: the list of GitHub may be late. */
  async function stepsOf(gh, repo, me, idea, sure) {
    const issues = `/repos/${repo}/issues`, all = [];
    const whole = await pages(gh, `${issues}?state=all&labels=${ST.TASK}&sort=created&direction=desc&`, (got) => { all.push(...got); return got.some((i) => i.number < idea.number); }); // a step is always newer than its idea
    if (!whole) return ST.unsure();
    const mine = (i) => !i.pull_request && Number.isSafeInteger(i.number) && ST.sourceOf(i.body) === idea.number && PT.isTheirs(i, me), found = all.filter(mine);
    if (sure) for (const [n, i] of found.entries()) if (ST.stateOf(i) === 'waiting') found[n] = await gh('GET', `${issues}/${i.number}`);
    const list = found.filter(mine).map(ST.stepOf).filter((x) => x.state).sort((a, b) => a.number - b.number), said = (idea.comments || []).filter((c) => PT.isTheirs(c, me) && PT.isDone(c.body)).pop(), done = list.find((x) => x.state === 'review');
    return { at: ST.groupOf(list, Date.now()), list, why: ST.whyOf(said && said.body), change: done ? await changeOf(gh, repo, me, done) : '' };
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
  /** What the page gets: the comments stay here. */
  async function look(gh, repo, me) { const { comments, ...now } = await find(gh, repo, me); return now; }
  /** One step from "waits" to "ready", unless it is another one by now. true = GitHub says it is ready. */
  async function letGo(gh, issues, step) {
    const now = await gh('GET', `${issues}/${step.number}`);
    if (ST.stateOf(now) !== 'waiting' || ST.textOf(now) !== step.text) throw coded('steps-changed');
    return ST.stateOf({ labels: await gh('PUT', `${issues}/${step.number}/labels`, { labels: ST.released(now) }) }) === 'ready';
  }

  /** `o`: api() = WizardApi, repo() = 'owner/name', login() = who is signed in, and for the tests fetch, limitMs, page. */
  function createDesk(o) {
    const borrow = (ref, work) => HO.borrow({ api: o.api(), ref, fetch: o.fetch, limitMs: o.limitMs, page: o.page }, work);
    return {
      plan(ref) { const api = o.api(), repo = o.repo(); return api.demo ? api.plan(ref) : borrow(ref, (gh) => look(gh, repo, o.login())); },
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

  return { createDesk };
});

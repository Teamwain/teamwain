// wizard/js/plan-desk.js — T102b (#1214): reads the plan of the app from the project and writes the answer of the person there, from their browser straight on GitHub.
// Like a hand-over of a file (predat.js): our server only lends a narrow access (one project, issues only) for one look or one answer and takes it back. It gets neither the plan nor the answer.
// The access lives in one variable of one call: never in storage, an address, the page or an error. The same file runs in the browser (window.WizardPlanDesk) and in the tests (CommonJS).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./plan-text.js'), require('./predat.js'));
  else root.WizardPlanDesk = factory(root.WizardPlanText, root.WizardHandOver);
})(typeof self !== 'undefined' ? self : this, function (PT, HO) {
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
   */
  async function finished(gh, issues, me, url) {
    const seen = new Set();
    let found = null, unsure = false;
    const all = await pages(gh, `${issues}/comments?sort=created&direction=desc&`, async (got) => {
      for (const c of got.filter((x) => PT.isDone(x.body))) {
        const number = Number(/\/issues\/(\d+)$/.exec(c.issue_url)?.[1]);
        if (!number || seen.has(number)) continue;
        if (seen.size >= IDEAS) { unsure = true; return true; }
        seen.add(number);
        const comments = await commentsOf(gh, `${issues}/${number}`), s = comments && PT.stateOf(comments, me);
        if (s && s.state === 'done') { found = Object.assign({ number }, s); return true; }
        if (!comments || PT.byAnother(comments, me)) unsure = true;
      }
      return false;
    });
    return found || (unsure || !all ? { state: 'unsure', url } : { state: 'none' });
  }

  /** The idea that matters most right now: one that waits for the person comes first, then the newest. The project takes the label away once the tasks are made: then the newest "done" in the comments of the project says so. */
  async function find(gh, repo, me) {
    const issues = `/repos/${repo}/issues`, open = await gh('GET', `${issues}?state=open&labels=${encodeURIComponent('teamwain:idea')}&per_page=${PAGE}`), seen = [];
    for (const i of (Array.isArray(open) ? open : []).filter((x) => !x.pull_request && Number.isSafeInteger(x.number)).slice(0, IDEAS)) {
      const comments = await commentsOf(gh, `${issues}/${i.number}`);
      seen.push(Object.assign({ number: i.number }, comments ? PT.stateOf(comments, me, true) : { state: 'question', url: i.html_url })); // too long to read here: GitHub shows it
    }
    if (!seen.length) return finished(gh, issues, me, `https://github.com/${repo}/issues`);
    return seen.sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || b.number - a.number)[0];
  }

  /** `o`: api() = WizardApi, repo() = 'owner/name', login() = who is signed in, and for the tests fetch, limitMs, page. */
  function createDesk(o) {
    const borrow = (ref, work) => HO.borrow({ api: o.api(), ref, fetch: o.fetch, limitMs: o.limitMs, page: o.page }, work);
    return {
      plan(ref) { const api = o.api(), repo = o.repo(); return api.demo ? api.plan(ref) : borrow(ref, (gh) => find(gh, repo, o.login())); },
      /** `body`: number, print (what the person saw), agree, answers, note. Rejects with the code `plan-changed` (another question by now, or somebody has answered) or `plan-on-github` (the project does not take an answer from here). */
      answerPlan(ref, body) {
        const api = o.api(), repo = o.repo();
        if (api.demo) return api.answerPlan(ref, body);
        return borrow(ref, async (gh) => {
          const now = await find(gh, repo, o.login());
          if (now.state !== 'waiting' || now.number !== body.number || now.plan.print !== body.print) throw coded('plan-changed');
          const text = now.plan.answers ? PT.answerText(now.plan, body) : '';
          if (!text) throw coded('plan-on-github');
          const made = await gh('POST', `/repos/${repo}/issues/${now.number}/comments`, { body: text });
          if (!made.performed_via_github_app || made.performed_via_github_app.id !== PT.TEAMWAIN_APP_ID) throw coded('plan-on-github'); // a wizard somebody runs on their own: the projects take only the word that came through ours
          return { url: made.html_url };
        });
      },
    };
  }

  return { createDesk };
});

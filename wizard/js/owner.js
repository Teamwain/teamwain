// wizard/js/owner.js — whose project it will be (T101a, #1138): the wizard speaks to somebody from a company; a person who is here for themselves says so with one click, and only then a project can be made on their own account.
// It is not the question "Who will use it?" of the first step (`build.audience`): that one is about the app, this one about the account the project belongs to.
// Pure functions and HTML strings; the same file runs in the browser (window.WizardOwner) and in the tests (CommonJS). Texts: `owner.*` of locales/<lang>/wizard.json. The lock itself is `mayMake` of model.js.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./model.js'));
  else root.WizardOwner = factory(root.WizardModel);
})(typeof self !== 'undefined' ? self : this, function (M) {
  'use strict';

  /** The page of the website for companies; it exists in English only. */
  var COMPANY_PAGE = '/for-companies';
  function companyUrl(siteUrl) { return String(siteUrl || '').replace(/\/+$/, '') + COMPANY_PAGE; }

  /** What the administrator of a company prepares: the accounts, the keys, the prices (site/content/<lang>/company-setup.md). */
  var GUIDE_PAGE = '/company-setup', GUIDE_LANGS = ['cs'];
  function guideUrl(siteUrl, lang) { return String(siteUrl || '').replace(/\/+$/, '') + (GUIDE_LANGS.indexOf(lang) >= 0 ? '/' + lang : '') + GUIDE_PAGE; }
  function guide(state, tr, h, siteUrl) { return siteUrl ? h.link(guideUrl(siteUrl, state.lang), 'link', tr('owner.guide'), GUIDE_LANGS.indexOf(state.lang) >= 0 ? '' : ' hreflang="en"') : ''; }

  /** T101c (#1141): a project in the account of the company itself. Off unless `companies` of config.json is true, or our server says the person is in the trial (T288, draft.js); our server has a switch of its own (ORG_PROJECTS) and proves every right at GitHub again. */
  function open(state) { return state.companies === true && state.solo !== true; }
  /** GitHub leads through the plans, the first one is free. */
  var NEW_ACCOUNT_URL = 'https://github.com/organizations/plan';
  /** People paste the whole address: `https://github.com/acme/…` is `acme`. */
  function accountOf(v) { var text = String(v || '').trim(), m = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/?#\s]+)/i.exec(text); return m ? m[1] : text.replace(/^@/, ''); }
  /** The project would be in another account: nothing of what GitHub said holds, an installation that runs is the one of the last account, and a name we made was free only there. */
  function otherPlace(state, unstart) {
    var p = state.project;
    if (M.isStarted(state)) unstart(state);
    if (p.name === p.suggested) p.name = p.suggested = '';
    Object.assign(p, M.freshCheck(), { lookup: null, waiting: false, checking: false, born: '', ask: 0, askBy: '', byHand: false }); // a click, or a no of GitHub, was about the last account
  }
  /** Another account = another project, whatever its name. `unstart`: draft.js. */
  function setCompany(state, v, unstart) {
    var name = accountOf(v);
    if (name === state.company) return;
    otherPlace(state, unstart); state.company = name; state.problem = null;
  }

  /** What our server says about the project of a company once and for all: asked again only when the person changes something. */
  var REFUSED = { 'not-a-company': 'owner.account.unknown', 'not-admin': 'owner.err.admin', 'repo-moved': 'owner.err.moved' };
  function refused(state, err) { var code = err && err.code; if (!M.companyOf(state) || !Object.prototype.hasOwnProperty.call(REFUSED, code)) return false; Object.assign(state.project, { refused: code, lookup: null, waiting: false }); return true; }
  /** The keys of the sentence at the field of the account and at the name of the project, '' = nothing is wrong. */
  function accountProblem(state) {
    var name = state.company;
    if (!name) return '';
    if (!M.ACCOUNT_RE.test(name)) return 'owner.account.rule';
    if (!M.companyOf(state)) return 'owner.account.self';
    return state.project.refused === 'not-a-company' || (state.project.lookup || {}).company === false ? REFUSED['not-a-company'] : '';
  }
  function nameProblem(state) { var code = state.project.refused; return code && code !== 'not-a-company' ? REFUSED[code] : ''; }

  /** The account of the company. `h`: esc, link. */
  function field(state, tr, h, siteUrl) {
    var err = accountProblem(state), esc = h.esc;
    return '<div class="field"><label for="f-company">' + esc(tr('owner.account.label')) + '</label><input id="f-company" data-field="company" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" value="' + esc(state.company) + '"' + (state.project.making ? ' disabled' : '')
      + (err ? ' aria-invalid="true"' : '') + ' aria-describedby="hint-company' + (err ? ' err-company' : '') + '"><p class="hint after" id="hint-company">' + esc(tr('owner.account.hint')) + '</p>'
      + (err ? '<p class="err" id="err-company" role="alert">' + esc(tr(err)) + '</p>' : '') + (M.companyOf(state) && !err ? '' : h.link(NEW_ACCOUNT_URL, 'link', tr('owner.account.new'))) + '<p class="hint">' + esc(tr('owner.cost')) + ' ' + h.link(M.PRICE_URLS.github, 'link', tr('price.github')) + '</p>' + guide(state, tr, h, siteUrl) + '</div>';
  }
  /** The person has answered GitHub, but the owner of the account may have to agree first. GitHub does not tell our server, so it is said before it can happen; `always` = also before the click. */
  function request(state, tr, h, always) {
    var who = M.companyOf(state);
    return who && (always || state.project.waiting) ? '<p class="hint" role="note">' + h.esc(tr('owner.request')) + ' ' + h.link(ownersUrl(who), 'link', tr('owner.request.who')) + '</p>' : '';
  }
  /** Whom to write to: GitHub shows the owners of the account to the people of the company. Our server never reads who they are. */
  function ownersUrl(company) { return 'https://github.com/orgs/' + encodeURIComponent(company) + '/people?query=role%3Aowner'; }
  /** The last page: the project must not hang on one person. `o`: esc, tr, link. */
  function second(state, o) {
    var who = M.companyOf(state), name = state.project.name;
    return !who || M.repoProblem(name) ? '' : '<section class="card second"><h3>' + o.esc(o.tr('owner.second.title')) + '</h3><p>' + o.esc(o.tr('owner.second.text')) + '</p>' + o.link('https://github.com/' + who + '/' + encodeURIComponent(name) + '/settings/access', 'btn', o.tr('owner.second.button')) + '</section>';
  }

  /** The second step is the stop for a company. Who came back to a project of theirs (`returning`) may still name it: nothing is made by that. */
  function stops(state) { return !M.mayMake(state) && state.returning !== true; }

  /** Nothing is asked about on GitHub at the stop, except a project whose installation was started: it may only have been out of sight for a moment. */
  function idle(state) { return stops(state) && !M.isStarted(state); }

  /** The second half of a double click: the switch back stands where the first click was, on the second step it may be any other button. A later click counts. `detail` = the count of clicks the browser gives. */
  var AGAIN_MS = 500;
  function again(state, action, detail, now) { var ms = now - state.switchedAt; return ms >= 0 && ms < AGAIN_MS && (action === 'switch-owner' || detail > 1); }

  /** The key of the sentence a screen reader says after the click. It goes to a place that is on the page from the start (#said in index.html): the screen itself is painted anew, and a new place is often not read. */
  function said(state) { return state.solo ? 'owner.solo.note' : state.screen === 'project' && !M.mayMake(state) && !open(state) ? words(state).text : ''; }
  /** 0.14.0: nobody is asked who will use the app any more, so who said nothing gets the question itself, and the way on alone leads. */
  function unsaid(state) { return state.oneStep === true && !state.build.audience; }
  /** CH3: who has just said "only me" is not told that the project is for a company. */
  function words(state) { return unsaid(state) ? { title: 'owner.whose.title', text: 'owner.solo.note' } : state.build.audience === 'me' ? { title: 'owner.whose.title', text: 'owner.whose.text' } : { title: 'owner.stop.title', text: 'owner.stop.text' }; }

  /** The click on the switch, there and back. A company waits for nothing on GitHub. `unstart`: draft.js. */
  function toggle(state, unstart) {
    var before = M.companyOf(state);
    state.solo = state.solo !== true; state.problem = null;
    if (!state.solo) state.project.waiting = false;
    if (before !== M.companyOf(state)) otherPlace(state, unstart);
    else if (state.companies) Object.assign(state.project, M.freshCheck(), { lookup: null, waiting: false });
  }

  /** The one line of the person who is here for themselves; after the click what it means, and the way back. The same id in both, so the focus stays on it. `h`: esc. */
  function line(state, tr, h, main) {
    var on = state.solo === true, button = function (text) { return '<button type="button" class="' + (on ? 'btn quiet link-like' : main ? 'btn main' : 'btn') + '" id="owner-switch" data-action="switch-owner">' + h.esc(text) + '</button>'; };
    return '<div class="owner">' + (on ? '<p>' + h.esc(tr('owner.solo.note')) + '</p>' + button(tr('owner.company')) : button(tr('owner.solo'))) + '</div>';
  }

  /** What a company gets instead of a project on the account of one person. #1135 (part 2) puts the real making of a project for a company here; nothing else in the wizard has to change. `h`: esc, link. */
  function company(state, tr, cfg, h) {
    var alone = state.build.audience === 'me' || unsaid(state), way = line(state, tr, h, alone), more = h.link(companyUrl(cfg.siteUrl), alone ? 'btn' : 'btn main', tr('owner.stop.link')); // who said "only me" a moment ago most likely goes on alone: that button leads
    return '<p class="lead">' + h.esc(tr(words(state).text)) + '</p>' + (alone ? way + more : more) + '<p class="hint">' + h.esc(tr('owner.stop.idea')) + '</p>' + (alone ? '' : way);
  }

  return { open: open, accountOf: accountOf, otherPlace: otherPlace, setCompany: setCompany, refused: refused, accountProblem: accountProblem, nameProblem: nameProblem, field: field, request: request, ownersUrl: ownersUrl, second: second, companyUrl: companyUrl, guideUrl: guideUrl, guide: guide, stops: stops, words: words, idle: idle, again: again, said: said, toggle: toggle, line: line, company: company };
});

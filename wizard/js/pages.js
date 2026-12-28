// wizard/js/pages.js — the card "Show your app to the world" of the progress screen (T85h, #1101): the installation may not switch GitHub Pages on, only the owner may, so the page says where and what to pick.
// It ticks itself only on proof: for a PUBLIC project GitHub answers `GET /repos/{owner}/{repo}/pages` to anybody, so no sign-in and no right of the app is used. Anything else (private, offline, refused) = the person says it.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./model.js'));
  else root.WizardPages = factory(root.WizardModel);
})(typeof self !== 'undefined' ? self : this, function (M) {
  'use strict';

  var API = 'https://api.github.com';
  var OWNER = /^(?=.{1,39}$)[A-Za-z0-9][A-Za-z0-9-]*(?:_[A-Za-z0-9]+)?$/;

  /** `owner/name` of the project, '' when either is not a valid name. */
  function repoOf(state) { var who = M.ownerOf(state) || ''; return OWNER.test(who) && !M.repoProblem(state.project.name) ? who + '/' + state.project.name : ''; }
  /** The page of the settings where the owner picks the source. */
  function settingsUrl(state) { var r = repoOf(state); return r && 'https://github.com/' + r + '/settings/pages'; }
  /** The address the app will have (core/ui/status.mjs pagesUrl; a test keeps both the same). */
  function siteUrl(state) {
    if (!repoOf(state)) return '';
    var host = M.ownerOf(state).toLowerCase() + '.github.io';
    return 'https://' + host + '/' + (state.project.name.toLowerCase() === host ? '' : state.project.name + '/');
  }
  /** Both marks hold the name of the project, so another project in the same tab starts from the beginning. */
  function isOn(state) { return !!state.pagesOn && state.pagesOn === state.project.name; }
  function asked(state) { state.pagesAsked = state.project.name; }
  function confirm(state) { state.pagesOn = state.project.name; }
  /** The installation has just started: what was sent decides about the card, also after a reload that forgets the pasted advice (a native app = no card). */
  function started(state) { state.pagesOn = state.pagesAsked = ''; state.pagesNone = M.deployOf(state) === 'pages' ? '' : state.project.name; }
  /** The marks in the draft of this tab: names of a project only. */
  var MARKS = ['pagesOn', 'pagesAsked', 'pagesNone'];
  function toDraft(state) { return MARKS.map(function (k) { return state[k] || ''; }); }
  function fromDraft(state, d) { MARKS.forEach(function (k, i) { state[k] = Array.isArray(d) && typeof d[i] === 'string' ? d[i] : ''; }); }

  /** After the person opened the settings: is the source really "GitHub Actions"? true = it was just proven (repaint). It never fails and never takes a tick back. */
  function check(state, doFetch) {
    var name = state.project.name, look = state.project.lookup || {};
    if (state.screen !== 'building' || !repoOf(state) || state.pagesAsked !== name || isOn(state) || look.private !== false) return Promise.resolve(false);
    return Promise.resolve().then(function () {
      return doFetch(API + '/repos/' + repoOf(state) + '/pages', { headers: { Accept: 'application/vnd.github+json' }, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
    }).then(function (res) { return res.ok ? res.json() : null; }).then(function (site) {
      if (!site || site.build_type !== 'workflow' || state.project.name !== name || isOn(state)) return false;
      confirm(state);
      return true;
    }).catch(function () { return false; });
  }

  /** `o`: esc, tr, link(url, cls, text, attrs). '' for a tool (nothing to show on the web). A project that is not known to be public gets the warning too: better once too often than an app seen by strangers. */
  function card(state, o) {
    var esc = o.esc, tr = o.tr, url = settingsUrl(state);
    if (!url || M.deployOf(state) !== 'pages' || state.pagesNone === state.project.name) return '';
    var head = '<section class="card pages"><h3>' + esc(tr('building.pages.title')) + '</h3>';
    if (isOn(state)) return head + '<p class="ok" role="status">✓ ' + esc(tr('building.pages.on')) + '</p><p>' + o.link(siteUrl(state), '', siteUrl(state)) + '</p></section>';
    var look = state.project.lookup || {};
    return head + (look.private === false || (state.visit && look.private !== true) ? '' : '<p>' + esc(tr('building.pages.private.short')) + '</p><details class="help" id="pages-how"' + (state.pagesHow ? ' open' : '') + '><summary class="link">' + esc(tr('building.open.how')) + '</summary><p>' + esc(tr('building.pages.private')) + '</p></details>') + '<p>' + esc(tr('building.pages.text')) + '</p><div class="row">'
      + o.link(url, 'ghost btn', tr('building.pages.open'), ' data-action="open-pages"') + '<button type="button" class="ghost" data-action="pages-done">' + esc(tr('building.pages.done')) + '</button></div></section>';
  }

  return { settingsUrl: settingsUrl, siteUrl: siteUrl, isOn: isOn, asked: asked, confirm: confirm, started: started, toDraft: toDraft, fromDraft: fromDraft, check: check, card: card };
});

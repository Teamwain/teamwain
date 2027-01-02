// wizard/js/update.js — "There is a new version of Teamwain" on the last page: one button, a message to Claude that is ready to send, and Claude does the rest (docs/update-with-claude.md). No key and no clicks on GitHub.
// The weekly run "Teamwain update" of the project writes the notice (core/update/plan.mjs); here it is only read. The message the person sends is their consent, so nothing is updated by a mere click.
// Pure functions and HTML strings; the same file runs in the browser (window.WizardUpdate) and in the tests (CommonJS).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./model.js'));
  else root.WizardUpdate = factory(root.WizardModel);
})(typeof self !== 'undefined' ? self : this, function (M) {
  'use strict';

  /** Copies of core/update/constants.mjs and plan.mjs (a test compares them). */
  var LABEL = 'teamwain:update', BOT = 'github-actions[bot]', MARK = /<!-- teamwain-update v1 for=(v\d{1,6}\.\d{1,6}\.\d{1,6}) -->/;
  /** The first version that carries the command and the guide the message names. */
  var SINCE = [0, 13, 0];
  function carries(version) { var v = version.slice(1).split('.').map(Number); for (var i = 0; i < 3; i += 1) if (v[i] !== SINCE[i]) return v[i] > SINCE[i]; return true; }

  /** The notice of the project out of its open issues: `{ version, url }`, null = there is none. Only the one its own workflow wrote; anybody may imitate the text. */
  function read(issues, repo) {
    var found = (Array.isArray(issues) ? issues : []).filter(function (i) { return i && !i.pull_request && i.state === 'open' && i.user && i.user.login === BOT && i.user.type === 'Bot' && Number.isSafeInteger(i.number); }).sort(function (a, b) { return b.number - a.number; })[0];
    var version = found && (MARK.exec(String(found.body || '')) || [])[1];
    return version && carries(version) ? { version: version, url: 'https://github.com/' + repo + '/issues/' + found.number } : null;
  }
  function valid(u) { return !!u && typeof u.version === 'string' && /^v\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(u.version) && /^https:\/\/github\.com\/[\w./-]+\/issues\/\d+$/.test(u.url); }

  /** The message of the person, '' when a piece is missing. */
  function message(state, tr, version) { return M.claudeMessage(tr('update.message'), M.ownerOf(state), state.project.name, '').split('{version}').join(version); }

  /** The card. `urlOf(message)` = the address that opens Claude with it (finish.js). A project with another AI gets the way through the notice: there is no message to send. In a company the same message works (CH67): where somebody else has to agree, Claude does not merge and says so (docs/update-with-claude.md). */
  function card(state, o, urlOf) {
    var u = state.plan && state.plan.ref === M.refOf(state, state.project.name) ? state.plan.update : null; if (!valid(u)) return '';
    var esc = o.esc, tr = o.tr, url = state.ai.choice === 'claude' ? urlOf(message(state, tr, u.version)) : '';
    return '<section class="card" id="teamwain-update"><h3>' + esc(tr('update.title', { version: u.version })) + '</h3><p>' + esc(tr(url ? 'update.text' : 'update.byHand')) + '</p><div class="row">' + o.link(url || u.url, 'btn', tr(url ? 'update.go' : 'update.show')) + '</div>'
      + (url ? '<p class="hint">' + esc(tr('update.after')) + '</p>' : '') + '</section>';
  }

  return { LABEL: LABEL, BOT: BOT, MARK: MARK, SINCE: SINCE, read: read, valid: valid, message: message, card: card };
});

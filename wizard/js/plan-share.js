// wizard/js/plan-share.js — T165 (#1366): the plan as a message for the colleague who does the work today: what the app will do, its areas, what the first version leaves out, and three short questions about the exceptions nobody wrote down.
// Nothing is sent and nothing is stored: the text only goes to the clipboard of the person (plan.js `share`), who pastes it into a message of their own. It is made of what the card shows, so a long plan is as short here as there.
// PURE. The same file runs in the browser (window.WizardPlanShare) and in the tests (CommonJS).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WizardPlanShare = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var ROWS = 9, GONE = '…';
  /** The second fold of a plan is what the first version will not do; the first one are the steps (core/connections/plan.mjs). */
  var NOT = 1;
  /** Marks nobody sees on GitHub, every address that leads to the project, to a place where its app may run or back to this wizard, and the number of a task. A longer number (an order, an invoice) is a word of the plan and stays. */
  var HIDDEN = /<!--[\s\S]*?(?:-->|$)|<!--/g, ADDRESS = /(^|[^\w.-])(?:https?:\/\/)?(?:[\w-]+\.)*(?:github\.com|github\.io|teamwain\.app|web\.app|firebaseapp\.com|workers\.dev|pages\.dev)(?![\w-]|\.[\w-])(?:[/:?#][^\s)\]>,;]*)?/gi, ISSUE = /(^|[^\w&])#\d{1,3}\b/g;
  function literal(text) { return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  /** One value of the plan without what belongs to the project only. `hide`: owner, repo (names on GitHub), print (of the question). */
  function clean(text, hide) {
    var out = String(text).replace(HIDDEN, '').replace(ADDRESS, '$1' + GONE);
    if (hide.owner && hide.repo) out = out.replace(new RegExp(literal(hide.owner + '/' + hide.repo) + '(?:#\\d+)?', 'gi'), GONE);
    if (hide.owner) out = out.replace(new RegExp('@' + literal(hide.owner) + '(?![\\w-])', 'gi'), GONE);
    if (hide.print) out = out.split(hide.print).join(GONE);
    return out.replace(ISSUE, '$1' + GONE).replace(/\s+/g, ' ').trim();
  }

  /** The whole message. `p` = the plan (plan-text.js readQuestion), `tr` = the words of the page, `keys` = their names in the catalog (plan.js SHARE). */
  function compose(p, tr, hide, keys) {
    var say = function (x) { return clean(x, hide || {}); }, bullets = function (items) { return items.map(function (x) { return '- ' + say(x); }).join('\n'); }, not = p.folds[NOT];
    return [
      say(p.title), bullets(p.does), p.areas.map(function (a) { return say(a.name) + ': ' + say(a.text); }).join('\n'),
      not && not.items.length ? say(not.title) + ':\n' + bullets(not.items) : '',
      tr(keys.ask) + '\n' + keys.questions.map(function (key, n) { return (n + 1) + '. ' + tr(key); }).join('\n'),
    ].filter(Boolean).join('\n\n');
  }

  /** A quiet link under the "yes", one sentence on where the answer belongs, and the text itself: seen only when the clipboard refused it. `said`: '' | copied | failed. A question about files has no plan to show. */
  function card(p, said, o, hide, keys) {
    if (!p.areas.length) return '';
    var esc = o.esc, word = said === 'copied' ? keys.copied : said === 'failed' ? keys.failed : '';
    return '<div class="plan-share"><button type="button" class="btn quiet link-like" id="plan-share" data-action="plan-share">' + esc(o.tr(keys.link)) + '</button><p class="hint">' + esc(o.tr(keys.hint)) + '</p>'
      + '<p class="' + (said === 'copied' ? 'ok' : 'hint') + '" role="status">' + (word ? esc(o.tr(word)) : '') + '</p>'
      + '<div class="field"' + (said === 'failed' ? '' : ' hidden') + '><label for="plan-share-text">' + esc(o.tr(keys.label)) + '</label><textarea id="plan-share-text" readonly rows="' + ROWS + '">' + esc(compose(p, o.tr, hide, keys)) + '</textarea></div></div>';
  }

  return { compose: compose, card: card, clean: clean };
});

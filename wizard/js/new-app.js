// wizard/js/new-app.js — "Build a new app" on the last page (T149, #1335): a tab with a finished project, or with a visit to somebody's project, had no way to another idea, not even after the page was loaded again.
// Pure functions and HTML strings; the same file runs in the browser (window.WizardNewApp) and in the tests (CommonJS). What the tab forgets is up to draft.js (`leave`).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./plan.js'));
  else root.WizardNewApp = factory(root.WizardPlan);
})(typeof self !== 'undefined' ? self : this, function (PL) {
  'use strict';

  /** The person wants a new app. `begun` = this browser holds an idea that is not finished (draft.js). true = something would be lost, so the page has to ask first: an answer to the plan that was written but not sent (it lives on this page only, so it comes first), or that idea. */
  function ask(state, begun) { state.newAsk = state.plan && PL.written(state.plan) ? 'answer' : begun ? 'idea' : ''; return !!state.newAsk; }
  /** "Back": true = to the idea (the page is loaded again), false = the answer stands on this very page, only the question goes away. */
  function back(state) { var idea = state.newAsk === 'idea'; state.newAsk = ''; return idea; }

  /** A quiet link; after the press, when there is something to lose, a question with the safe way first. It keeps the id, so the focus stays there. */
  function card(state, o) {
    var esc = o.esc, tr = o.tr, button = function (cls, action, key, id) { return '<button type="button" class="' + cls + '" data-action="' + action + '"' + (id ? ' id="new-app"' : '') + '>' + esc(tr(key)) + '</button>'; };
    if (!state.newAsk) return '<div class="row">' + button('quiet link-like', 'new-app', 'building.done.new', true) + '</div>';
    return '<section class="card soft" id="new-app-ask"><p role="alert">' + esc(tr('building.new.ask')) + '</p><div class="row">' + button('ghost', 'new-app-back', state.newAsk === 'idea' ? 'project.back' : 'nav.back', true) + button('ghost', 'new-app-over', 'building.new.again') + '</div></section>';
  }

  return { ask: ask, back: back, card: card };
});

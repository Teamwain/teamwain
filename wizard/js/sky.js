// wizard/js/sky.js — where the person is (T100a, #1116): one sentence and how far they are. Since 0.14.0 it is not drawn any more (Filip: the picture only took the place of the work); a screen reader still gets it as the title of the page.
// Pure functions and HTML strings except `paint`; the same file runs in the browser (window.WizardSky) and in the tests (CommonJS). Texts: `sky.*` of locales/<lang>/wizard.json.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./model.js'), require('./invite.js'), require('./owner.js'), require('./plan.js'));
  else root.WizardSky = factory(root.WizardModel, root.WizardInvite, root.WizardOwner, root.WizardPlan);
})(typeof self !== 'undefined' ? self : this, function (M, IV, OW, PL) {
  'use strict';

  /** The three steps of the person. */
  var STARS = ['idea', 'project', 'ai'];

  /**
   * Where the person is: `say` = which sentence, `now` = the star they are lighting ('' = none), `done` = the stars that are lit, `step` = "n of 3" (0 = nothing is counted, 4 = all done).
   * A lit star never goes out again (T100b): the order of the stars is the order of the steps, and a page beside them keeps what was lit. The page after the installation is still the AI until it is proven connected; a promised file belongs to the idea.
   */
  function place(state) {
    var idea = !!(state.build && state.build.description);
    if (state.copilotReturn) return { say: 'ai', now: 'ai', done: ['idea', 'project'], step: 0 };
    if (state.gate) return { say: 'project', now: idea ? 'project' : '', done: idea ? ['idea'] : [], step: 0 };
    if (M.ADD_SCREENS.indexOf(state.screen) >= 0) return { say: 'idea', now: 'idea', done: ['project', 'ai'], step: 0 };
    if (state.screen === 'building' && IV.connected(M.visibleSteps((state.progress && state.progress.steps) || []))) {
      var steps = PL.agreedAt(state); // T153: "the team has started working" only when it has
      if (steps && steps !== 'waiting' && steps !== 'running' && (PL.asks(state) || !M.withFile(state))) return { say: 'steps', now: '', done: ['idea', 'project', 'ai'], step: 0 };
      if (PL.visits(state)) return { say: 'visit', now: '', done: ['idea', 'project', 'ai'], step: 0 }; // CH49: nobody has read the project yet, so nobody knows that an answer is missing
      if (PL.asks(state)) return { say: 'plan', now: '', done: ['idea', 'project', 'ai'], step: 0 }; // T102b: a plan that waits for a word is not "done"
      return M.withFile(state) ? { say: 'idea', now: 'idea', done: ['project', 'ai'], step: 3 } : { say: 'built', now: '', done: ['idea', 'project', 'ai'], step: STARS.length + 1 };
    }
    if (state.screen === M.OTHER_AI || state.screen === 'building') return { say: 'ai', now: 'ai', done: ['idea', 'project'], step: 3 };
    if (state.screen === 'project') return { say: OW.stops(state) ? 'idea' : 'project', now: 'project', done: ['idea'], step: 2 }; // T101a: a company is not told that we store the app with one person
    return { say: 'idea', now: 'idea', done: [], step: 1 };
  }

  /** The words over the page: "2 of 3", "Done" or nothing. */
  function count(state, tr) {
    var n = place(state).step;
    return n > STARS.length ? tr('sky.done') : n ? tr('step.of', { n: n, total: STARS.length }) : '';
  }

  /** The title of the page: the sentence and the number of finished steps. */
  function render(state, tr, esc) {
    var p = place(state), ai = tr('ai.' + (state.copilotReturn ? 'copilot' : state.ai.choice) + '.title');
    return '<h1>' + esc(tr('sky.' + p.say + '.big', { ai: ai })) + '</h1>' + (p.step || p.now ? '<p>' + esc(tr('sky.map', { n: p.done.length, total: STARS.length })) + '</p>' : '');
  }

  /** Writes the sky, the count and the word of the switch into the page; the sky only when it changed, so a repaint of the progress does not light the star again and again. */
  var shown = '';
  function paint(doc, state, tr, esc) {
    var html = render(state, tr, esc);
    if (html !== shown) { shown = html; doc.getElementById('sky').innerHTML = html; }
    doc.getElementById('count').textContent = count(state, tr);
    doc.getElementById('look').textContent = tr('look.dark');
  }

  return { STARS: STARS, place: place, count: count, render: render, paint: paint };
});

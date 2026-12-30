// wizard/js/sky.js — the night sky beside the wizard (T100a, #1116): one big sentence and the Big Dipper that shows how far the person is. Three stars are theirs (idea, project, AI), the rest is built by the team.
// Pure functions and HTML strings except `paint`; the same file runs in the browser (window.WizardSky) and in the tests (CommonJS). Colours are classes of app.css. Texts: `sky.*` of locales/<lang>/wizard.json.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./model.js'), require('./invite.js'), require('./owner.js'), require('./plan.js'));
  else root.WizardSky = factory(root.WizardModel, root.WizardInvite, root.WizardOwner, root.WizardPlan);
})(typeof self !== 'undefined' ? self : this, function (M, IV, OW, PL) {
  'use strict';

  /** The three stars of the person along the handle of the Dipper: where they are and where their names stand. */
  var STARS = [
    { id: 'idea', x: 26, y: 236, tx: 12, ty: 270 },
    { id: 'project', x: 92, y: 192, tx: 70, ty: 166 },
    { id: 'ai', x: 160, y: 180, tx: 136, ty: 216 },
  ];
  var BOWL = [[230, 166], [238, 268], [358, 280], [384, 166]];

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

  function dot(x, y, r, cls) { return '<circle class="' + cls + '" cx="' + x + '" cy="' + y + '" r="' + r + '"/>'; }
  function line(a, b, on) { return '<line class="' + (on ? 'way on' : 'way') + '" x1="' + a[0] + '" y1="' + a[1] + '" x2="' + b[0] + '" y2="' + b[1] + '"/>'; }

  /** The picture is only for the eyes: a screen reader gets the one sentence with the number of finished steps. */
  function render(state, tr, esc) {
    var p = place(state), ai = tr('ai.' + (state.copilotReturn ? 'copilot' : state.ai.choice) + '.title');
    var on = function (id) { return id === p.now || p.done.indexOf(id) >= 0; };
    var all = p.done.length === STARS.length;
    var ways = STARS.map(function (s, i) { var next = STARS[i + 1]; return line([s.x, s.y], next ? [next.x, next.y] : BOWL[0], next ? on(s.id) && on(next.id) : all); }).join('');
    var stars = STARS.map(function (s) {
      var now = s.id === p.now;
      return (on(s.id) ? dot(s.x, s.y, now ? 26 : 17, 'halo') : '') + dot(s.x, s.y, now ? 9 : 7, on(s.id) ? 'star on' : 'star') + '<text x="' + s.tx + '" y="' + s.ty + '">' + esc(s.id === 'ai' ? ai : tr('sky.star.' + s.id)) + '</text>';
    }).join('');
    var lit = p.done.length + (p.now ? 1 : 0);
    return '<h1>' + esc(tr('sky.' + p.say + '.big', { ai: ai })) + '</h1><p class="under">' + esc(tr('sky.' + p.say + '.under')) + '</p>'
      + (p.step || p.now ? '<p class="sr">' + esc(tr('sky.map', { n: p.done.length, total: STARS.length })) + '</p>' : '')
      + '<svg class="map" aria-hidden="true" viewBox="0 0 440 330"><polyline class="way" points="' + BOWL.concat([BOWL[0]]).join(' ') + '"/><line class="way far" x1="384" y1="166" x2="410" y2="52"/>' + ways
      + BOWL.map(function (b) { return dot(b[0], b[1], 6, 'star'); }).join('') + stars + dot(410, 52, 22, 'halo app') + dot(410, 52, 9, 'star app')
      + '<text x="307" y="230" text-anchor="middle">' + esc(tr('sky.star.team')) + '</text><text x="426" y="20" text-anchor="end">' + esc(tr('sky.star.app')) + '</text></svg>'
      + '<div class="dashes" aria-hidden="true">' + STARS.map(function (s, i) { return '<span' + (i < lit ? ' class="on"' : '') + '></span>'; }).join('') + '</div>';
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

// wizard/js/claude-steps.js — the card "connect Claude" of the progress screen (live test 24. 12. 2026): it opens only once the project is installed, and it shows step by step what to do in Claude.
// Before, one click opened Claude and started the installation at the same time: a start that failed stayed unseen in the first tab and the hourly task had no file to read. Pure, no DOM, no network.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WizardClaudeSteps = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** Where a person connects GitHub to Claude, when Claude asks for it. */
  var GITHUB_CONNECTOR = 'https://claude.ai/customize/connectors/integration-github';
  var STEPS = ['open', 'send', 'github', 'confirm', 'back'];

  /** true = the installation is proven done, so the message to Claude has something to work with. */
  function installed(steps) { return (steps || []).some(function (s) { return s && s.id === 'install' && s.state === 'done'; }); }

  /** The small picture of a chat: the message, the key Enter, the answer. Only for the eyes (aria-hidden); the list next to it says the same in words. */
  function picture(esc, tr) {
    return '<div class="chat-demo" aria-hidden="true"><span class="cd-title">Claude</span><span class="cd-message">' + esc(tr('building.claude.demo.message')) + '</span>'
      + '<span class="cd-key">Enter ↵</span><span class="cd-answer">' + esc(tr('building.claude.demo.confirm')) + '</span><span class="cd-done">✓ ' + esc(tr('building.claude.demo.done')) + '</span></div>';
  }

  /** `o`: esc, tr, link(url, cls, text), claudeUrl, turn (T92p: "Your turn" instead of the title). */
  function guide(o) {
    var esc = o.esc, tr = o.tr;
    return (o.turn || '<h3>' + esc(tr('building.claude.title')) + '</h3>') + picture(esc, tr)
      + '<ol class="how">' + STEPS.map(function (k) { return '<li>' + esc(tr('building.claude.' + k)) + (k === 'github' ? '<br>' + o.link(GITHUB_CONNECTOR, 'ghost btn', tr('building.claude.connect')) : '') + '</li>'; }).join('') + '</ol>'
      + o.link(o.claudeUrl, 'primary btn finish', tr('building.claude.button'));
  }

  /** Why the page does not know how far the project is, or that it takes long. `kind`: check = our server does not answer (asked again), stopped = no more questions until the person taps, slow = the installation runs unusually long. `o.main`: nothing else on the page is the main button. */
  function trouble(o, kind) {
    var esc = o.esc, tr = o.tr;
    if (['check', 'stopped', 'slow'].indexOf(kind) < 0) return '';
    return '<section class="card failure" role="alert"><p>' + esc(tr('building.trouble.' + kind)) + '</p><div class="row"><button type="button" class="' + (o.main ? 'primary' : 'ghost') + '" data-action="retry-progress">' + esc(tr('project.check.retry')) + '</button>'
      + o.link(o.projectUrl, 'ghost btn', tr('building.issue')) + '</div></section>';
  }

  /** The sign-in ended before the installation was proven done: never Claude, only the way to sign in again. */
  function signIn(o) {
    var esc = o.esc, tr = o.tr;
    return '<section class="card failure" role="alert"><h3>' + esc(tr('project.expired.title')) + '</h3><p>' + esc(tr('building.expired.early')) + '</p><a class="primary btn" data-action="login" href="' + esc(o.loginUrl) + '">' + esc(tr('project.expired.button')) + '</a></section>';
  }

  /** Shown until the installation is done. What does not depend on it goes on meanwhile (GitHub in Claude); Claude itself is a locked button, so nobody can be faster than the installation. */
  function wait(o) {
    var esc = o.esc, tr = o.tr;
    return '<section class="card"><h3>' + esc(tr('building.claude.meanwhile')) + '</h3><p>' + esc(tr('building.claude.first')) + '</p><p>' + o.link(GITHUB_CONNECTOR, 'ghost btn', tr('building.claude.connect')) + '</p>'
      + '<button type="button" class="primary finish" disabled aria-describedby="claude-wait">' + esc(tr('building.claude.button')) + '</button><p class="hint" id="claude-wait" role="status">' + esc(tr(o.stopped ? 'building.claude.locked' : 'building.claude.wait')) + '</p></section>';
  }

  return { GITHUB_CONNECTOR: GITHUB_CONNECTOR, STEPS: STEPS, installed: installed, guide: guide, wait: wait, trouble: trouble, signIn: signIn };
});

// wizard/js/finish.js — the last step "Connect Claude" and the page "Your part is done" (T100b, #1118). The installation runs by itself in the background; the person only opens Claude, sends the message and comes back.
// Pure functions and HTML strings; the same file runs in the browser (window.WizardFinish) and in the tests (CommonJS). A project started with another AI has no message to send: it keeps the list of the installation.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./model.js'), require('./claude-steps.js'), require('./invite.js'), require('./pages.js'), require('./first-file.js'), require('./owner.js'), require('./plan.js'));
  else root.WizardFinish = factory(root.WizardModel, root.WizardClaudeSteps, root.WizardInvite, root.WizardPages, root.WizardFirstFile, root.WizardOwner, root.WizardPlan);
})(typeof self !== 'undefined' ? self : this, function (M, CS, IV, PG, FF, OW, PL) {
  'use strict';

  var STATES = ['pending', 'running', 'done', 'failed'];
  /** What the team does next, and when. A screen reader hears the word too, the dot is only for the eyes. */
  var PLAN = [['running', 'now'], ['pending', 'you'], ['pending', 'next'], ['pending', 'last']];

  function stepsOf(state) { return M.visibleSteps((state.progress && state.progress.steps) || []); }

  /** The "Finish with Claude" link: a new Claude chat with the message written. '' without whole hours. */
  function claudeUrlOf(state, tr, cfg) {
    if (!M.aiWindowOf(state)) return '';
    var when = M.claudeWhen(state, tr('ai.claude.when.day'), tr('ai.claude.when.night'), tr('ai.claude.when.always'));
    return M.claudeLink(cfg.claudeUrl, M.claudeMessage(tr('ai.claude.message'), M.ownerOf(state), state.project.name, when));
  }

  /** T88d (#823): lock the main branch: only once the software is installed (the installation writes straight into the branch) and not for a private project (the note says why). GitHub does not tell this page the result: the overview does. */
  function lockCard(state, o) {
    var esc = o.esc, tr = o.tr, url = M.lockUrl(M.ownerOf(state), state.project.name);
    if (!CS.installed(stepsOf(state)) || !url || (state.project.lookup && state.project.lookup.private === true)) return '';
    return '<section class="card lock"><h3>' + esc(tr('building.lock.title')) + '</h3><p>' + esc(tr('building.lock.text')) + '</p><ol class="how"><li>' + esc(tr('building.lock.step1')) + '</li><li>' + esc(tr('building.lock.step2')) + '</li><li>' + esc(tr('building.lock.step3')) + '</li></ol><div class="row">'
      + '<a class="ghost btn" download="' + M.LOCK_FILE + '" href="' + esc(M.lockFileHref()) + '">' + esc(tr('building.lock.file')) + '</a>' + o.link(url, 'ghost btn', tr('building.lock.open')) + '</div></section>';
  }

  /** The address of the app, the lock and what a private project cannot do. Open for a public project (there the person has something to switch on), folded for a private one. */
  function settings(state, o) {
    if (state.visit && !PL.knows(state)) return ''; // T102d: nobody has said yet whether the project is private
    var look = state.project.lookup || {}, open = state.moreOpen === undefined ? look.private !== true : state.moreOpen;
    var inside = (CS.installed(stepsOf(state)) ? PG.card(state, o) : '') + lockCard(state, o) + (look.scope === 'all' ? '<p class="hint" role="note">' + o.esc(o.tr('project.scopeAll.title') + '. ' + o.tr('project.scopeAll.text', { repo: state.project.name })) + ' ' + o.link(M.installSettingsUrl(look.installationId, M.companyOf(state)), 'link', o.tr('project.scopeAll.button')) + '</p>' : '') + (look.private === true ? '<p class="hint" role="note">' + o.esc(o.tr('project.privateWarning')) + '</p>' : '');
    return inside && '<details class="help" id="project-more"' + (open ? ' open' : '') + '><summary class="link">' + o.esc(o.tr('building.done.more')) + '</summary>' + inside + '</details>';
  }
  /** Everybody can read a public project: said on every page of the last step. */
  function publicNote(state, o) { var look = state.project.lookup || {}; return look.private === false ? '<p class="hint" role="note">' + o.esc(o.tr('project.publicNote')) + '</p>' : ''; }

  /** The address of the overview is known from the start, the page exists only once everything is installed; T99b: for a private project it does not exist on free GitHub, so the way leads into the project itself. */
  function overview(state, o) {
    var url = state.progress && state.progress.pulpitUrl, look = state.project.lookup || {};
    if (url && look.private !== true) return { link: o.link(url, 'ghost btn tall', o.tr('building.pulpit')), note: '' };
    return { link: o.link(o.projectUrl, 'ghost btn tall', o.tr('building.ai.project')), note: url ? '<p class="hint" role="note">' + o.esc(o.tr('building.pulpit.private')) + '</p>' : '' };
  }

  /** The AI was connected before the approved text got here (another tab, another AI): the text goes first, the rest of the page as always. */
  function waits(state, o) { return '<h2>' + o.esc(o.tr('building.file.waits')) + '</h2>' + FF.send(state, o) + '<div class="row">' + overview(state, o).link + '</div>' + publicNote(state, o); }

  /** T102d: a visit through the link over an idea that is not finished: the way back to it. */
  function back(state, o) { return state.visit && state.visitBack ? '<div class="row"><button type="button" class="quiet link-like" data-action="end-visit">' + o.esc(o.tr('project.back')) + '</button></div>' : ''; }
  /** The person has nothing to do any more; with a file they promised, or a plan that waits for their word (T102b), exactly one thing. */
  function done(state, o) {
    var esc = o.esc, tr = o.tr, file = M.withFile(state), claude = state.ai.choice === 'claude', see = overview(state, o);
    var idea = state.handover ? '<button type="button" class="' + (file ? 'ghost' : 'quiet link-like') + '" data-action="add-wish">' + esc(tr('building.done.idea')) + '</button>' : o.link(M.ideaUrl(M.ownerOf(state), state.project.name), 'quiet link-like btn', tr('building.done.idea'));
    var table = !!state.fileSent && state.fileSent === state.project.name;
    var agreed = state.plan && state.plan.at === 'done'; // the first two are behind
    var noLink = (state.project.lookup || {}).private === true && M.deployOf(state) === 'pages'; // free GitHub gives a private project no address: no link for the colleagues is promised
    var plan = PLAN.map(function (p, i) { return agreed ? [i < 2 ? 'done' : i === 2 ? 'running' : 'pending', i < 2 ? '' : i === 2 ? 'now' : 'last'] : p; }).map(function (p, i) { return '<li class="' + p[0] + '"><div><span>' + esc(i === 0 && table ? tr('building.done.1.file') : tr('building.done.' + (i + 1))) + '</span><p>' + esc(tr(i === 3 && noLink ? 'building.pages.private' : 'building.done.' + (i + 1) + '.text')) + '</p></div><b>' + esc(tr(p[1] ? 'building.done.' + p[1] : 'building.state.done')) + '</b></li>'; }).join('');
    if (PL.visits(state)) return '<h2>' + esc(tr(PL.title(state))) + '</h2>' + o.problem(state, tr) + PL.card(state, o) + '<div class="row">' + see.link + '</div>';
    if (PL.asks(state)) return '<h2>' + esc(tr(PL.title(state))) + '</h2>' + PL.card(state, o) + '<div class="row">' + see.link + '</div>' + see.note + publicNote(state, o) + OW.second(state, o) + settings(state, o);
    return (file ? '<h2>' + esc(tr('add.connected')) + '</h2><div class="row"><button type="button" class="primary" data-action="add-file">' + esc(tr('add.file')) + '</button>' + idea + '</div>'
      : '<h2>' + esc(tr('building.done.title')) + '</h2><p class="lead">' + esc(tr(PL.lead(state) || 'building.done.lead')) + '</p><ol class="progress plan">' + plan + '</ol>' + PL.card(state, o))
      + '<div class="row">' + see.link + (file ? '' : idea) + '</div>' + see.note + publicNote(state, o)
      + OW.second(state, o) + (claude ? CS.apps(o) : '') + settings(state, o);
  }

  /** The installation could not be asked for: what happened and the one way on. */
  function notStarted(state, o) {
    var esc = o.esc, tr = o.tr, at = function (html) { return o.problem(state, tr) + '<section class="card retry" role="group">' + html + '</section>'; };
    if (state.problem === 'err.otherAi') return at('<button type="button" class="primary" data-action="new-project">' + esc(tr('ai.otherAi.button')) + '</button>');
    return at('<p>' + esc(tr('ai.finish.failed')) + '</p>' + (state.problem === 'err.expired' ? '<a class="primary btn" data-action="login" href="' + esc(o.loginUrl) + '">' + esc(tr('project.expired.button')) + '</a>'
      : '<button type="button" class="primary" data-action="retry-finish">' + esc(tr('ai.finish.retry')) + '</button>'));
  }

  function failure(o) { return '<section class="card failure" role="alert"><h3>' + o.esc(o.tr('building.failed.title')) + '</h3><p>' + o.esc(o.tr('building.failed.text')) + '</p><div class="row">' + o.link(o.projectUrl, 'primary btn', o.tr('building.failed.help')) + CS.another(o) + '</div></section>'; }

  /** ChatGPT and Copilot: the person has finished the connection on GitHub, here the installation ticks itself off. */
  function otherAi(state, o, steps, failed, file) {
    var esc = o.esc, tr = o.tr;
    var list = steps.map(function (s) {
      var st = STATES.indexOf(s.state) >= 0 ? s.state : 'pending';
      return '<li class="' + st + '"><span>' + esc(tr('building.step.' + s.id)) + '</span><b>' + esc(tr('building.state.' + st)) + '</b></li>';
    }).join('');
    return '<h2>' + esc(tr('building.title')) + '</h2><p class="lead">' + esc(tr('building.lead')) + '</p><ul class="progress" role="status" aria-live="polite">' + list + '</ul>'
      + (failed ? '' : file) + (failed ? failure(o) : state.aiExpired ? (file ? '' : CS.signIn(o)) : CS.trouble(o, state.checkHelp || (state.aiSlow ? 'slow' : ''))) + publicNote(state, o) + (state.issueUrl && !state.checkHelp ? '<p>' + o.link(state.issueUrl, 'ghost btn', tr('building.issue')) + '</p>' : '');
  }

  /** `h` = the helpers of render.js: esc, link, nav, problem. */
  function render(state, tr, cfg, h) {
    var esc = h.esc, steps = stepsOf(state), ready = CS.installed(steps), claude = state.ai.choice === 'claude';
    var o = { esc: esc, tr: tr, problem: h.problem, link: function (u, c, t, a) { return h.link(u, c, t, a || '', false, M.LIMITS.claudeUrl); }, claudeUrl: claudeUrlOf(state, tr, cfg), projectUrl: state.issueUrl || M.repoIssuesUrl(M.ownerOf(state), state.project.name), loginUrl: cfg.loginUrl || '#',
      name: state.project.name, ready: ready, stopped: state.checkHelp === 'stopped', main: !ready };
    if (IV.connected(steps)) return FF.pending(state) ? waits(state, o) : done(state, o) + back(state, o);
    var file = FF.send(state, o), hold = FF.pending(state); // T100c: an approved text gets into the project before Claude can be opened
    o.overview = overview(state, o).link;
    var failed = steps.some(function (s) { return s.state === 'failed'; });
    if (!claude && !state.problem) return otherAi(state, o, steps, failed, file);
    var sent = ready && !hold && state.claudeOpened === state.project.name;
    var out = '<h2>' + esc(tr(sent ? 'building.claude.sent.title' : 'building.claude.title')) + '</h2><p class="lead">' + esc(tr(sent ? 'building.claude.sent.lead' : 'building.claude.lead')) + '</p>';
    if (state.problem) return out + notStarted(state, o) + publicNote(state, o) + (M.isStarted(state) ? '' : h.nav(tr, { back: true }));
    if (failed) return out + failure(o);
    if (state.aiExpired && (!ready || hold)) return out + CS.signIn(o);
    if (hold && (ready || state.first.now)) { o.ready = false; o.why = file && state.first.now !== 'sending' ? 'building.file.locked' : 'building.file.sending'; }
    if (state.aiExpired) return out + '<section class="card" role="status"><p>' + esc(tr('building.ai.expired')) + '</p><div class="row">' + o.link(o.claudeUrl, 'ghost btn', tr('building.ai.again')) + o.link(o.projectUrl, 'ghost btn', tr('building.ai.project')) + '</div></section>';
    return out + CS.picture(o) + CS.trouble(o, state.checkHelp || (state.aiSlow && !ready ? 'slow' : '')) + (o.why === 'building.file.sending' || sent ? '' : file) + (sent && o.claudeUrl ? CS.waiting(o) : CS.open(o)) + (sent && state.aiSlow ? CS.slow(o) : '')
      + (ready && !hold ? CS.apps(o) : '') + publicNote(state, o)
      + '<div class="asides"><button type="button" class="quiet link-like" data-action="other-ai">' + esc(tr('building.otherAi')) + '</button></div>';
  }

  return { render: render, claudeUrlOf: claudeUrlOf, PLAN: PLAN };
});

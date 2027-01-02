// wizard/js/finish.js — the last step "Connect Claude" and the page "Your part is done" (T100b, #1118). The installation runs by itself in the background; the person only opens Claude, sends the message and comes back.
// Pure functions and HTML strings; the same file runs in the browser (window.WizardFinish) and in the tests (CommonJS). A project started with another AI has no message to send: it keeps the list of the installation.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./model.js'), require('./steps.js'), require('./claude-steps.js'), require('./invite.js'), require('./pages.js'), require('./first-file.js'), require('./owner.js'), require('./plan.js'), require('./office.js'), require('./new-app.js'), require('./update.js'));
  else root.WizardFinish = factory(root.WizardModel, root.WizardSteps, root.WizardClaudeSteps, root.WizardInvite, root.WizardPages, root.WizardFirstFile, root.WizardOwner, root.WizardPlan, root.WizardOffice, root.WizardNewApp, root.WizardUpdate);
})(typeof self !== 'undefined' ? self : this, function (M, ST, CS, IV, PG, FF, OW, PL, OF, NA, UP) {
  'use strict';

  var STATES = ['pending', 'running', 'done', 'failed'];
  /** What the team does next, and when. A screen reader hears the word too, the dot is only for the eyes. */
  var PLAN = [['running', 'now'], ['pending', 'you'], ['pending', 'next'], ['pending', 'last']];

  function stepsOf(state) { return M.visibleSteps((state.progress && state.progress.steps) || []); }

  /** CH5: a Claude Code session with the project already chosen (code.claude.com/docs/en/mobile, "Start a session from a link"; on a computer /docs/en/web-quickstart, "Pre-fill sessions"). */
  var CLAUDE_IN_PROJECT = 'https://claude.ai/code/new';
  /** CH44: the cloud every plan starts with. Without it the page may choose the person's own computer or server, which has no access to the new project. */
  var CLAUDE_CLOUD = 'Default';
  function inProjectUrl(owner, repo, message) {
    var link = message && M.claudeLink(CLAUDE_IN_PROJECT, message);
    return link && link.replace('?q=', function () { return '?environment=' + CLAUDE_CLOUD + '&repo=' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo) + '&q='; });
  }
  /** The "Finish with Claude" link, '' without whole hours. `claudeInProject` of config.json is the one switch: false = a new chat that connects the project itself (the whole message), true = a session in the project (one sentence, the rest is in `.claude/connect.md`). */
  function claudeUrlOf(state, tr, cfg) {
    var p = state.project; if (p.startWindow && (M.isStarted(state) || (p.startSent && p.startSent === p.name))) state = Object.assign({}, state, { ai: Object.assign({}, state.ai, { window: p.startWindow }) }); // the hours this project was installed with; what stands in Settings now is for the next app
    if (!M.aiWindowOf(state)) return '';
    var when = M.claudeWhen(state, tr('ai.claude.when.day'), tr('ai.claude.when.night'), tr('ai.claude.when.always'));
    var message = M.claudeMessage(tr(inside(cfg) ? 'ai.claude.short' : 'ai.claude.message'), M.ownerOf(state), state.project.name, when), allow = allowOf(state);
    return openClaude(state, cfg, message.replace(CS.CLAUDE_ON_GITHUB.slice(8), function () { return allow.slice(8); })) || openClaude(state, cfg, message); // CH72: when Claude does not see the project, it sends the person to the page with this project already chosen
  }
  function allowOf(state) { return CS.allowUrl(CS.idsOf(state.project.name, state.project.lookup, state.claudeIds)); }
  function inside(cfg) { return cfg.claudeInProject === true; }
  /** Claude with this message written in, ready to be sent. */
  function openClaude(state, cfg, message) { return inside(cfg) ? inProjectUrl(M.ownerOf(state), state.project.name, message) : M.claudeLink(cfg.claudeUrl, message); }

  /** T88d (#823): lock the main branch: only once the software is installed (the installation writes straight into the branch) and not for a private project (the note says why). GitHub does not tell this page the result: the overview does. */
  function lockCard(state, o) {
    var esc = o.esc, tr = o.tr, url = M.lockUrl(M.ownerOf(state), state.project.name);
    if (!CS.installed(stepsOf(state)) || !url || (state.project.lookup && state.project.lookup.private === true)) return '';
    return '<section class="card lock"><h3>' + esc(tr('building.lock.title')) + '</h3><p>' + esc(tr('building.lock.text')) + '</p><ol class="how"><li>' + esc(tr('building.lock.step1')) + '</li><li>' + esc(tr('building.lock.step2')) + '</li><li>' + esc(tr('building.lock.step3')) + '</li></ol><div class="row">'
      + '<a class="btn" download="' + M.LOCK_FILE + '" href="' + esc(M.lockFileHref()) + '">' + esc(tr('building.lock.file')) + '</a>' + o.link(url, 'btn', tr('building.lock.open')) + '</div></section>';
  }

  /** The address of the app, the lock and what a private project cannot do. Open for a public project (there the person has something to switch on), folded for a private one. */
  function settings(state, o) {
    if (state.visit && !PL.knows(state)) return ''; // T102d: nobody has said yet whether the project is private
    var look = state.project.lookup || {}, open = state.moreOpen === undefined ? look.private !== true : state.moreOpen;
    var inside = (CS.installed(stepsOf(state)) ? PG.card(state, o) : '') + lockCard(state, o) + (look.private === true ? '<p class="hint" role="note">' + o.esc(o.tr('project.privateWarning')) + '</p>' : '');
    return inside && '<details class="help" id="project-more"' + (open ? ' open' : '') + '><summary class="link">' + o.esc(o.tr('building.done.more')) + '</summary>' + inside + '</details>';
  }
  /** T265 (#1599): the app may open every project of the person: it stops nobody (T125), but it is said in plain sight, never in the folded part. */
  function scopeNote(state, o) {
    var look = state.project.lookup || {};
    return look.scope !== 'all' ? '' : '<p class="hint" id="scope-all" role="note">' + o.esc(o.tr('project.scopeAll.title') + '. ' + o.tr('project.scopeAll.text', { repo: state.project.name })) + ' ' + o.link(M.installSettingsUrl(look.installationId, M.companyOf(state)), 'link', o.tr('project.scopeAll.button')) + '</p>';
  }
  /** Who can open the project: too wide an access of our app, and that everybody can read a public one. Said on every page of the last step. */
  function publicNote(state, o) { var look = state.project.lookup || {}; return scopeNote(state, o) + (look.private === false ? '<p class="hint" role="note">' + o.esc(o.tr('project.publicNote')) + '</p>' : '') + watchNote(state, o); }
  /** T135 (#1291): the server says that it checks the app of this project; the way to switch it off is the label itself (worker/src/solo-watch.mjs; a test compares the name). */
  var WATCH_LABEL = 'teamwain:app-watch';
  function watchNote(state, o) {
    if (!state.progress || state.progress.watch !== true) return '';
    return '<p class="hint" id="app-watch" role="note">' + o.esc(o.tr('building.done.watch')) + ' ' + o.link(M.repoIssuesUrl(M.ownerOf(state), state.project.name).replace(/issues$/, 'labels') + '?q=' + encodeURIComponent(WATCH_LABEL), 'link', o.tr('building.done.watchOff', { label: WATCH_LABEL })) + '</p>';
  }

  /** The address of the overview is known from the start, the page exists only once everything is installed; T99b: for a private project it does not exist on free GitHub, so the way leads into the project itself. */
  function overview(state, o) {
    var url = state.progress && state.progress.pulpitUrl, look = state.project.lookup || {};
    if (url && look.private !== true) return { url: url, link: o.link(url, 'btn', o.tr('building.pulpit')), note: '' };
    return { link: o.link(o.projectUrl, 'btn', o.tr('building.ai.project')), note: url ? '<p class="hint" role="note">' + o.esc(o.tr('building.pulpit.private')) + '</p>' : '' };
  }

  /** The AI was connected before the approved text got here (another tab, another AI): the text goes first, the rest of the page as always. */
  function waits(state, o) { return '<h2>' + o.esc(o.tr('building.file.waits')) + '</h2>' + FF.send(state, o) + '<div class="row">' + overview(state, o).link + '</div>' + publicNote(state, o); }

  /** T102d: a visit through the link over an idea that is not finished: the way back to it. */
  function back(state, o) { return state.visit && state.visitBack ? '<div class="row"><button type="button" class="btn quiet link-like" data-action="end-visit">' + o.esc(o.tr('project.back')) + '</button></div>' : ''; }
  /** CH43: where the finished app is going to be used. On this computer: the project has a page that saves it as a file. On the phone: a permanent address on the person's own Cloudflare account, step by step; a project of an older version or of a company does not have it, and the page says so instead of offering a way that does not work. */
  var ADDRESS_PAGE = 'https://dash.cloudflare.com/?to=/:account/workers-and-pages/create', ADDRESS_STEPS = ['1', '2', '3', '4', '5'];
  function phone(state, o) {
    var esc = o.esc, tr = o.tr, repo = state.project.name;
    return '<p>' + esc(tr('building.phone.text')) + '</p><p class="hint">' + esc(tr('building.phone.note')) + '</p><details class="help" id="where-phone-how"' + (state.phoneOpen ? ' open' : '') + '><summary class="link">' + esc(tr('building.phone.how')) + '</summary><ol>'
      + ADDRESS_STEPS.map(function (n) { return '<li>' + esc(tr('building.phone.' + n, { repo: repo })) + '</li>'; }).join('') + '</ol><div class="row">' + o.link(ADDRESS_PAGE, 'btn', tr('building.phone.go')) + '</div><p class="hint">' + esc(tr('building.phone.iphone')) + '</p></details>';
  }
  function where(state, url, o, idea, steps) {
    var esc = o.esc, tr = o.tr;
    return '<h2>' + esc(tr('building.app.title')) + '</h2><p class="lead" role="status">' + esc(tr('building.where')) + '</p>'
      + '<section class="card" id="where-computer"><h3>' + esc(tr('building.where.computer')) + '</h3><p>' + esc(tr('building.where.computer.text')) + '</p><div class="row">' + o.link(url, 'btn main', tr('building.where.computer.go')) + '</div><p class="hint">' + esc(tr('building.where.computer.note')) + '</p></section>'
      + '<section class="card" id="where-phone"><h3>' + esc(tr('building.where.phone')) + '</h3>' + (steps.phone === true && !M.companyOf(state) ? phone(state, o) : '<p class="hint">' + esc(tr('building.where.phone.soon')) + '</p>') + '</section><div class="row">' + idea + '</div>';
  }
  /** CH42: the first version is merged: the app and one big button that opens it, instead of a list of finished steps; '' = there is no such link. A link that is still being made says so. */
  function ready(state, o, steps, idea) {
    var url = ST.appOf(steps), soon = steps.at === 'done' && steps.soon === true; if (!url && !soon) return '';
    if (url && steps.keep === true) return where(state, url, o, idea, steps);
    return '<h2>' + o.esc(o.tr('building.app.title')) + '</h2><p class="lead" role="status">' + o.esc(o.tr(url ? 'building.app.lead' : 'building.app.soon')) + '</p>'
      + (url ? '<div class="row">' + o.link(url, 'btn main', o.tr('building.change.app')) + idea + '</div><p class="hint" role="note" id="app-trial">' + o.esc(o.tr('building.app.note')) + '</p>' : '');
  }
  /** The person has nothing to do any more; with a file they promised, or a plan that waits for their word (T102b), exactly one thing. */
  function done(state, o) {
    var esc = o.esc, tr = o.tr, file = M.withFile(state), claude = state.ai.choice === 'claude', see = overview(state, o);
    var idea = state.handover ? '<button type="button" class="' + (file ? 'btn' : 'btn quiet link-like') + '" data-action="add-wish">' + esc(tr('building.done.idea')) + '</button>' : o.link(M.ideaUrl(M.ownerOf(state), state.project.name), 'btn quiet link-like', tr('building.done.idea'));
    var table = !!state.fileSent && state.fileSent === state.project.name;
    var told = !!state.plan && (state.plan.at === 'off' || !!state.plan.said || state.plan.busy) && state.plan.ref === M.refOf(state, state.project.name); // T140: a no is said beside a promised file too, with the way to look again; T147: so is a sign-in that ended and a plan that is not there; T148: and it stays while the project is being asked
    var moves = PL.converting(state), agreed = moves !== 'plan' && PL.agreed(state), redo = PL.redoing(state), made = state.plan && state.plan.at === 'done', steps = PL.stepsOf(state), now = made ? ST.third(steps) : ['running', 'now']; // the first two are behind; T153: once the steps are made, the third says what they say
    o.overview = see.url || '';
    if (!file && PL.reading(state)) return (state.plan.busy && PL.card(state, o)) || '<p class="lead" role="status">' + esc(tr('building.loading')) + '</p>'; // CH33: nothing about the project before it was read (after a sign-in, the card says it is loading)
    var twin = made && steps.at !== 'waiting' && (steps.at === 'review') === (!!see.url && !ST.direct(steps)) && !ST.partOf(steps); // the main button leads there already
    var inside = (state.project.lookup || {}).private === true && M.deployOf(state) === 'pages'; // T143: free GitHub gives a private project no address, the app opens from a link in the project
    var unknown = typeof (state.project.lookup || {}).private !== 'boolean' && M.deployOf(state) === 'pages'; // CH26: nobody knows yet who can open it (a page loaded again), so nothing is said about it
    var plan = PLAN.map(function (p, i) { return agreed ? i < 2 ? ['done', ''] : i === 2 ? now : ['pending', 'last'] : p; }).map(function (p, i) { return '<li class="' + p[0] + '"><div><span>' + esc(i === 0 && redo ? tr('building.done.1.redo') : i === 0 && table ? tr('building.done.1.file') : tr('building.done.' + (i + 1))) + '</span>' + (i === 3 && unknown ? '' : '<p>' + esc(tr(i === 0 && redo ? 'building.done.1.redo.text' : i === 3 && inside ? 'building.done.4.private' : 'building.done.' + (i + 1) + '.text')) + '</p>') + (i === 3 && inside ? '<details class="help" id="app-open"' + (state.howOpen ? ' open' : '') + '><summary class="link">' + esc(tr('building.open.how')) + '</summary><p>' + esc(tr('building.done.4.how')) + '</p></details>' : '') + '</div><b>' + esc(tr(p[1] ? 'building.done.' + p[1] : 'building.state.done')) + '</b></li>'; }).join('');
    if (PL.visits(state)) return '<h2>' + esc(tr(PL.title(state))) + '</h2>' + o.problem(state, tr) + PL.card(state, o) + '<div class="row">' + see.link + '</div>' + NA.card(state, o);
    if (PL.asks(state)) return '<h2>' + esc(tr(PL.title(state))) + '</h2>' + PL.card(state, o) + o.update + (twin ? '' : '<div class="row">' + see.link + '</div>') + see.note + publicNote(state, o) + OF.card(state, o) + OW.second(state, o) + NA.card(state, o) + settings(state, o);
    var app = made && !file && !moves ? ready(state, o, steps, idea) : ''; if (app) return app + PL.card(state, o) + o.update + publicNote(state, o) + OF.card(state, o) + OW.second(state, o) + NA.card(state, o) + settings(state, o);
    return (file ? '<h2>' + esc(tr('add.connected')) + '</h2><div class="row"><button type="button" class="btn main" data-action="add-file">' + esc(tr('add.file')) + '</button>' + idea + '</div>' + (told ? PL.card(state, o) : '')
      : '<h2>' + esc(tr(moves ? 'office.convert' : made ? ST.title(steps) : 'building.done.title')) + '</h2><p class="lead">' + esc(tr(moves === 'plan' ? 'office.convert.plan' : moves ? 'office.wait' : PL.lead(state) || 'building.done.lead')) + '</p>' + PL.card(state, o) + '<ol class="progress plan">' + plan + '</ol>')
      + o.update + '<div class="row">' + see.link + (file ? '' : idea) + '</div>' + see.note + publicNote(state, o)
      + OF.card(state, o) + OW.second(state, o) + (claude ? CS.apps(o) : '') + NA.card(state, o) + settings(state, o);
  }

  /** The installation could not be asked for: what happened and the one way on. */
  function notStarted(state, o) {
    var esc = o.esc, tr = o.tr, at = function (html) { return o.problem(state, tr) + '<section class="card retry" role="group">' + html + '</section>'; };
    if (state.problem === 'err.otherAi') return at('<button type="button" class="btn main" data-action="new-project">' + esc(tr('ai.otherAi.button')) + '</button>');
    return at('<p>' + esc(tr('ai.finish.failed')) + '</p>' + (state.problem === 'err.expired' ? '<a class="btn main" data-action="login" href="' + esc(o.loginUrl) + '">' + esc(tr('project.expired.button')) + '</a>'
      : '<button type="button" class="btn main" data-action="retry-finish">' + esc(tr('ai.finish.retry')) + '</button>'));
  }

  function failure(o) { return '<section class="card failure" role="alert"><h3>' + o.esc(o.tr('building.failed.title')) + '</h3><p>' + o.esc(o.tr('building.failed.text')) + '</p><div class="row">' + o.link(o.projectUrl, 'btn main', o.tr('building.failed.help')) + CS.another(o) + '</div></section>'; }

  /** ChatGPT and Copilot: the person has finished the connection on GitHub, here the installation ticks itself off. */
  function otherAi(state, o, steps, failed, file) {
    var esc = o.esc, tr = o.tr;
    var list = steps.map(function (s) {
      var st = STATES.indexOf(s.state) >= 0 ? s.state : 'pending';
      return '<li class="' + st + '"><span>' + esc(tr('building.step.' + s.id)) + '</span><b>' + esc(tr('building.state.' + st)) + '</b></li>';
    }).join('');
    return '<h2>' + esc(tr('building.title')) + '</h2><p class="lead">' + esc(tr('building.lead')) + '</p><ul class="progress" role="status" aria-live="polite">' + list + '</ul>'
      + (failed ? '' : file) + (failed ? failure(o) : state.aiExpired ? (file ? '' : CS.signIn(o)) : CS.trouble(o, state.checkHelp || (state.aiSlow ? 'slow' : ''))) + publicNote(state, o) + (state.issueUrl && !state.checkHelp ? '<p>' + o.link(state.issueUrl, 'btn', tr('building.issue')) + '</p>' : '');
  }

  /** T261: whoever came back to this project may have meant another one: the way to the list, which opens nothing by itself. */
  function other(state, h, tr) { return state.cameBack && state.cameBack === state.project.name ? '<div class="asides"><button type="button" class="btn quiet link-like" data-action="other-project">' + h.esc(tr('project.mine.another')) + '</button></div>' : ''; }

  /** `h` = the helpers of render.js: esc, link, nav, problem. */
  function render(state, tr, cfg, h) { return page(state, tr, cfg, h) + other(state, h, tr); }
  function page(state, tr, cfg, h) {
    var esc = h.esc, steps = stepsOf(state), ready = CS.installed(steps), claude = state.ai.choice === 'claude';
    var o = { esc: esc, tr: tr, problem: h.problem, link: function (u, c, t, a) { return h.link(u, c, t, a || '', false, M.LIMITS.claudeUrl); }, claudeUrl: claudeUrlOf(state, tr, cfg), projectUrl: state.issueUrl || M.repoIssuesUrl(M.ownerOf(state), state.project.name), loginUrl: cfg.loginUrl || '#',
      name: state.project.name, allowUrl: allowOf(state), ready: ready, stopped: state.checkHelp === 'stopped', main: !ready };
    var wait = ready && !state.checkHelp && !PL.exists(state) ? CS.files(o, state.progress.filesUrl) : ''; // CH17: on every page of the last step, also once Claude is connected; not once a plan exists, the work goes on without the files and the plan is what counts
    o.update = UP.card(state, o, function (message) { return openClaude(state, cfg, message); });
    if (IV.connected(steps)) return wait + (FF.pending(state) ? waits(state, o) : (claude && state.claudeOpened === state.project.name && !M.withFile(state) && !PL.agreed(state) ? CS.linked(o) : '') + done(state, o) + back(state, o));
    var file = FF.send(state, o), hold = FF.pending(state); // T100c: an approved text gets into the project before Claude can be opened
    o.overview = overview(state, o).link;
    var failed = steps.some(function (s) { return s.state === 'failed'; });
    if (!claude && !state.problem) return otherAi(state, o, steps, failed, file);
    var sent = ready && !hold && state.claudeOpened === state.project.name;
    var asks = sent && state.aiSlow && !state.checkHelp && !state.problem && !state.aiExpired; // CH5: nothing from Claude for a minute, so it most likely waits for a "yes"
    var out = '<h2>' + esc(tr(asks ? 'building.ai.slow' : sent ? 'building.claude.sent.title' : 'building.claude.title')) + '</h2>' + (asks ? '' : '<p class="lead">' + esc(tr(sent ? 'building.claude.sent.lead' : 'building.claude.lead')) + '</p>');
    if (state.problem) return out + notStarted(state, o) + publicNote(state, o) + (M.isStarted(state) ? '' : h.nav(tr, { back: true }));
    if (failed) return out + failure(o);
    if (state.aiExpired && (!ready || hold)) return out + CS.signIn(o);
    if (ready && !hold && !sent && !state.aiExpired && !state.checkHelp && M.companyOf(state) && state.claudeAllowed !== state.project.name) return wait + CS.allowFirst(o, M.companyOf(state)) + publicNote(state, o) + otherWay(o); // CH72
    if (hold && (ready || state.first.now)) { o.ready = false; o.why = file && state.first.now !== 'sending' ? 'building.file.locked' : 'building.file.sending'; }
    if (state.aiExpired) return out + wait + '<section class="card" role="status"><p>' + esc(tr('building.ai.expired')) + '</p>' + CS.yes(o) + '<div class="row">' + o.link(o.claudeUrl, 'btn', tr('building.ai.again')) + o.link(o.projectUrl, 'btn', tr('building.ai.project')) + '</div></section>';
    if (asks && o.claudeUrl) return out + wait + CS.asks(o) + CS.picture(o) + CS.slow(o) + CS.apps(o) + publicNote(state, o) + otherWay(o);
    return out + wait + (sent && o.claudeUrl ? CS.waiting(o) : '') + CS.picture(o) + CS.trouble(o, state.checkHelp || (state.aiSlow && !ready ? 'slow' : '')) + (o.why === 'building.file.sending' || sent ? '' : file) + CS.yes(o) + (sent ? '' : CS.account(o)) + (sent && o.claudeUrl ? '' : CS.open(o))
      + (ready && !hold && !sent && !state.checkHelp && M.companyOf(state) ? CS.allowNote(o) : '') + (ready && !hold ? CS.apps(o) : '') + publicNote(state, o) + otherWay(o);
  }
  function otherWay(o) { return '<div class="asides"><button type="button" class="btn quiet link-like" data-action="other-ai">' + o.esc(o.tr('building.otherAi')) + '</button></div>'; }

  return { render: render, other: other, claudeUrlOf: claudeUrlOf, CLAUDE_IN_PROJECT: CLAUDE_IN_PROJECT, PLAN: PLAN, ADDRESS_STEPS: ADDRESS_STEPS };
});

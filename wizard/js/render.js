// wizard/js/render.js — the pure function `render(state, dict, cfg)` -> an HTML string of the current screen (T28c, #467). No DOM, no network, no storage.
// Every value from the state is escaped; a link is shown only when it is a plain https link. The starting code field is `type=password`, `autocomplete=off` and never gets a `value`.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./model.js'), require('./notoken.js'), require('./server.js'), require('./budget.js'), require('./build.js'), require('./invite.js'), require('./project.js'), require('./finish.js'), require('./connections.js'));
  else root.WizardRender = factory(root.WizardModel, root.WizardNoToken, root.WizardServer, root.WizardBudget, root.WizardBuild, root.WizardInvite, root.WizardProject, root.WizardFinish, root.WizardConnections);
})(typeof self !== 'undefined' ? self : this, function (M, NT, SV, BG, BD, IV, PR, FN, CN) {
  'use strict';

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function makeTr(dict) {
    return function (key, vars) {
      var text = dict && typeof dict[key] === 'string' ? dict[key] : key;
      return text.replace(/\{([A-Za-z_][A-Za-z0-9_]*)\}/g, function (m, k) { return vars && vars[k] != null ? String(vars[k]) : m; });
    };
  }
  /** `sameTab`: the link leaves this tab (the install page returns to the wizard through the OAuth redirect; the draft and the session live in THIS tab's sessionStorage). */
  function link(url, cls, label, attrs, sameTab, max) {
    var safe = M.safeUrl(url, max);
    return safe ? '<a class="' + cls + '" href="' + esc(safe) + '"' + (sameTab ? ' rel="noopener noreferrer"' : ' target="_blank" rel="noopener noreferrer"') + (attrs || '') + '>' + esc(label) + '</a>' : '';
  }
  function nav(tr, o) {
    return '<div class="nav">' + (o.next ? '<button type="button" class="' + (o.secondary ? 'btn' : 'btn main') + '" data-action="' + o.next + '"' + (o.disabled ? ' disabled' : '') + '>' + esc(tr(o.label || 'nav.next')) + '</button>' : '')
      + (o.back ? '<button type="button" class="btn quiet" data-action="back">' + esc(tr(o.backLabel || 'nav.back')) + '</button>' : '') + '</div>';
  }
  function problem(state, tr) { return state.problem ? '<p class="problem" role="alert">' + esc(tr(state.problem)) + '</p>' : ''; }

  /** What the three steps borrow from here (build.js, project.js, finish.js). */
  var HELP = { esc: esc, link: link, nav: nav, problem: problem, addButtons: addButtons };
  function build(state, tr, cfg) { return BD.render(state, tr, cfg, HELP); }
  function project(state, tr, cfg) { return PR.render(state, tr, cfg, HELP); }
  function building(state, tr, cfg) { return FN.render(state, tr, cfg, HELP); }

  /**
   * T71d (#649): the foldable "No token (recommended)" section under the provider choice: the steps of the chosen provider (a Jules card is always informational, it has no choice card),
   * for Claude the generated task text with a Copy button. Copilot has a button that asks the Worker for a one-use link (relay, T71f). Texts: catalog keys `notoken.*`.
   */
  function noToken(state, tr, cfg) {
    var plan = NT.noTokenPlan(state.ai.choice, { backendUrl: cfg && cfg.backendUrl, repo: state.login && state.project.name ? M.ownerOf(state) + '/' + state.project.name : '', tr: tr });
    if (!plan) return '';
    var steps = plan.steps.map(function (k) { return '<li>' + esc(tr(k, plan.vars)) + '</li>'; }).join('');
    var verify = plan.verifyKey ? '<p class="hint">' + esc(tr('notoken.verify')) + '</p>' : '';
    var copy = '';
    if (plan.provider === 'claude') {
      if (plan.appUrl) copy += link(plan.appUrl, 'btn', tr('notoken.claude.app'));
      if (plan.copyText) {
        copy += '<label for="notoken-text">' + esc(tr('notoken.text.label')) + '</label><textarea id="notoken-text" class="notoken-text" readonly rows="5">' + esc(plan.copyText) + '</textarea>'
          + '<button type="button" class="btn" data-action="copy-notoken-text">' + esc(tr('notoken.copy')) + '</button>'
          + (state.notokenNote ? '<p class="hint" role="status">' + esc(tr(state.notokenNote)) + '</p>' : '');
      }
    }
    var note = plan.note ? '<p class="hint">' + esc(tr(plan.note)) + '</p>' : '';
    var jules = '<section class="card notoken-jules"><h4>' + esc(tr('notoken.jules.title')) + '</h4><ol class="how">' + NT.NOTOKEN_PROVIDERS.filter(function (p) { return p.id === 'jules'; })[0].steps.map(function (k) { return '<li>' + esc(tr(k, plan.vars)) + '</li>'; }).join('') + '</ol><p class="hint">' + esc(tr('notoken.jules.note')) + ' ' + esc(tr('notoken.verify')) + '</p></section>';
    return '<details class="card notoken" open><summary>' + esc(tr('notoken.title')) + '</summary><ol class="how">' + steps + '</ol>' + verify + note + copy + jules + '</details>'
      + (plan.advancedKey ? '<h3 class="advanced">' + esc(tr(plan.advancedKey)) + '</h3>' : '');
  }

  /**
   * T78c (#729): what Copilot cannot work without (the permission and the lines for the settings file) stays in plain sight ABOVE the main button (the click moves the page on), outside the block for IT.
   */
  function copilotNeed(state, tr, cfg) {
    var plan = NT.noTokenPlan(state.ai.choice, { backendUrl: cfg && cfg.backendUrl, tr: tr });
    if (!plan || plan.provider !== 'copilot' || !plan.authorizeAction) return '';
    return '<section class="card need"><h3>' + esc(tr('ai.copilot.need.title')) + '</h3><p>' + esc(tr('ai.copilot.need.allow')) + '</p>'
      + '<button type="button" class="btn" data-action="' + plan.authorizeAction + '"' + (state.copilotBusy || state.copilotAllowed ? ' disabled' : '') + '>' + esc(state.copilotAllowed ? tr('notoken.copilot.allowedBtn') : tr('notoken.copilot.authorize')) + '</button>'
      + (state.notokenNote ? '<p class="hint" role="status">' + esc(tr(state.notokenNote)) + '</p>' : '')
      + '<p>' + esc(tr('ai.copilot.need.config')) + '</p><label for="notoken-copilot">' + esc(tr('notoken.copilot.snippet')) + '</label><textarea id="notoken-copilot" class="notoken-text" readonly rows="9">' + esc(plan.snippet) + '</textarea></section>';
  }

  var MANUAL_KEYS = { off: 'server.token.manual.off', 'app-permission': 'server.token.manual.app-permission', forbidden: 'server.token.manual.forbidden', error: 'server.token.manual.error' };

  /** T69b2b: the "Get registration token" button (only with a known repository) and what came back. The token lives in `state.runnerToken` (memory only, dropped when the step is left). */
  function runnerToken(state, tr, repo) {
    if (!repo) return '';
    var v = state.runnerToken;
    var btn = '<p><button type="button" class="btn" data-action="get-runner-token"' + (state.runnerBusy ? ' disabled' : '') + '>' + esc(tr('server.token.button')) + '</button></p>';
    if (!v) return btn;
    var note = state.runnerNote ? '<p class="hint" role="status">' + esc(tr(state.runnerNote)) + '</p>' : '';
    if (v.kind === 'token') {
      return btn + '<label for="runner-token">' + esc(tr('server.token.label')) + '</label><input id="runner-token" class="notoken-text" type="text" readonly autocomplete="off" value="' + esc(v.token) + '">'
        + '<button type="button" class="btn" data-action="copy-runner-token">' + esc(tr('server.token.copy')) + '</button>'
        + '<p class="hint">' + esc(tr(SV.expiryTime(v.expiresAt) ? 'server.token.valid' : 'server.token.validNoTime', { time: SV.expiryTime(v.expiresAt) })) + '</p>' + note;
    }
    return btn + '<p class="hint" role="status">' + esc(tr(MANUAL_KEYS[v.reason] || MANUAL_KEYS.error)) + '</p>';
  }

  /**
   * T69b1 (#670): "Do you have a server (Linux)?" under the "no token" block: a Yes/No switch, the steps, and the one command in a readonly textarea with a Copy button. Nothing is stored or sent.
   * Texts: catalog keys `server.*`; the plan comes from server.js (no command for an invalid repository).
   */
  function server(state, tr) {
    var repo = state.login && state.project.name ? M.ownerOf(state) + '/' + state.project.name : '';
    var has = state.hasServer === 'yes' ? true : state.hasServer === 'no' ? false : null;
    var plan = SV.serverPlan({ repo: repo, hasServer: has, lang: state.lang });
    var pick = ['yes', 'no'].map(function (k) {
      var on = state.hasServer === k;
      return '<label class="card choice' + (on ? ' on' : '') + '"><input type="radio" name="hasServer" data-field="hasServer" value="' + k + '"' + (on ? ' checked' : '') + '><span class="ct">' + esc(tr('server.' + k)) + '</span></label>';
    }).join('');
    var steps = plan.steps.length ? '<ol class="how">' + plan.steps.map(function (k) { return '<li>' + esc(tr(k, plan.vars)) + '</li>'; }).join('') + '</ol>' : '';
    var rel = plan.releaseUrl ? '<p>' + link(plan.releaseUrl, 'btn', tr('server.release', plan.vars)) + '</p>' : '';
    var cmd = plan.command
      ? '<label for="server-command">' + esc(tr('server.command.label')) + '</label><textarea id="server-command" class="notoken-text" readonly rows="3">' + esc(plan.command) + '</textarea>'
        + '<button type="button" class="btn" data-action="copy-server-command">' + esc(tr('server.copy')) + '</button>'
        + (state.serverNote ? '<p class="hint" role="status">' + esc(tr(state.serverNote)) + '</p>' : '')
      : '';
    return '<section class="card server"><h3>' + esc(tr('server.title')) + '</h3><p class="hint">' + esc(tr('server.lead')) + '</p><div class="cards two">' + pick + '</div>' + steps + rel + cmd + (has === true ? runnerToken(state, tr, plan.command ? repo : '') : '') + '</section>';
  }

  /**
   * "I use another AI" (T100b, #1118: beside the last step; before, this was the last step itself): the person picks the AI and one link opens the place where they finish the connection.
   * T59a (#589): ChatGPT (Codex) and Copilot: the GitHub page of the new repository (run "Codex login" / switch the Copilot agent on). It is a real link (target=_blank), so the browser opens the tab at once (no popup block);
   * the glue (`finish-provider`) starts the installation at the same click. Claude leads back to its own step. No token is typed here.
   */
  function ai(state, tr, cfg) {
    var a = state.ai, p = state.project;
    var soon = cfg.aiSoon || NT.SOON_CHOICES, firm = M.companyOf(state); // `cfg.aiSoon` = override for the tests of the kept paths
    if (firm) soon = soon.concat('copilot'); // T101c: our server knows Copilot and an own computer only in a project of a person
    var claude = a.choice === 'claude', waits = soon.indexOf(a.choice) >= 0;
    var pick = NT.AI_CARDS.filter(function (k) { return soon.indexOf(k) >= 0 || M.AIS.indexOf(k) >= 0; }).map(function (k) {
      if (soon.indexOf(k) >= 0) return '<label class="card choice soon"><input type="radio" name="ai" value="' + k + '" disabled><span class="ct">' + esc(tr('ai.' + k + '.title')) + '</span><span class="cx">' + esc(tr('ai.soon.badge')) + '</span></label>';
      var on = a.choice === k;
      return '<label class="card choice' + (on ? ' on' : '') + '"><input type="radio" name="ai" data-field="aiChoice" value="' + k + '"' + (on ? ' checked' : '') + '><span class="ct">' + esc(tr('ai.' + k + '.title')) + '</span><span class="cx">' + esc(tr('ai.' + k + '.text')) + '</span></label>';
    }).join('');
    var cards = '<div class="cards two">' + pick + '</div>', back = nav(tr, { back: true });
    // T83a (#812): an unfinished draft may still hold a choice that is "coming soon" now: no button and nothing technical until the person takes Claude
    if (waits) return '<h2>' + esc(tr('building.otherAi')) + '</h2><p class="lead">' + esc(tr('ai.soon.pick')) + '</p>' + problem(state, tr) + cards + back;
    // T83a: the project was already started with another AI: no success, no retry, one way out. The installation starts by itself with Claude, so a later choice of another AI needs a new project (the idea stays).
    var clash = state.problem === 'err.otherAi' || (!claude && M.isStarted(state) && p.startedAi !== a.choice);
    if (clash) return '<h2>' + esc(tr('building.otherAi')) + '</h2>' + problem(Object.assign({}, state, { problem: 'err.otherAi' }), tr) + cards + '<button type="button" class="btn main" data-action="new-project">' + esc(tr('ai.otherAi.button')) + '</button>' + back;
    // T78c (#729): the money / public-project warning is always visible; everything technical sits in one closed block (`state.itOpen` keeps it open across repaints)
    var forIt = '<p class="hint billing" role="note">' + esc(tr('ai.billing')) + '</p><details class="card for-it" id="for-it"' + (state.itOpen ? ' open' : '') + '><summary>' + esc(tr('ai.advanced')) + '</summary>' + noToken(state, tr, cfg) + (firm ? '' : server(state, tr)) + BG.renderBudget(state, tr) + '</details>';
    if (claude) return '<h2>' + esc(tr('building.otherAi')) + '</h2>' + cards + '<button type="button" class="btn main finish" data-action="use-claude">' + esc(tr('ai.useClaude')) + '</button>' + forIt;
    var key = 'ai.finish.' + a.choice, url = M.providerLink(a.choice, M.ownerOf(state), p.name), cls = state.problem ? 'btn' : 'btn main';
    var body = (url ? link(url, cls + ' finish', tr(key + '.button'), ' data-action="finish-provider"', false, M.LIMITS.claudeUrl) : '<button type="button" class="' + cls + ' finish" disabled>' + esc(tr(key + '.button')) + '</button>')
      + '<p class="hint">' + esc(tr(key + '.hint')) + '</p>'
      // T50e (#533): the click already opened the next tab; when the installation could not start, say what to do and offer to try again WITHOUT a second new tab (a button, not the link)
      + (state.problem ? '<section class="card retry" role="group"><p>' + esc(tr(key + '.failed')) + '</p>' + (state.problem === 'err.expired' ? '<a class="btn main" data-action="login" href="' + esc(cfg.loginUrl || '#') + '">' + esc(tr('project.expired.button')) + '</a>' : '<button type="button" class="btn main" data-action="retry-finish">' + esc(tr('ai.finish.retry')) + '</button>') + '</section>' : '');
    return '<h2>' + esc(tr(key + '.title')) + '</h2><p class="lead">' + esc(tr(key + '.lead')) + '</p>' + problem(state, tr) + cards + copilotNeed(state, tr, cfg) + body + forIt + back;
  }

  /** T73f (#844): "Add a file" and "Write the first wish"; the main one is what the person asked for. */
  function addButtons(tr, file, wishKey, quiet) {
    var one = function (action, key, main) { return '<button type="button" class="' + (main ? 'btn main' : 'btn') + '" data-action="' + action + '">' + esc(tr(key)) + '</button>'; };
    var add = one('add-file', 'add.file', file && !quiet), wish = one('add-wish', wishKey, !file);
    return '<div class="row">' + (file ? add + wish : wish + add) + '</div>';
  }

  /** T73f: the screens `file` and `wish`. The page itself is put into #add-box by predat.js once the sign-in is checked. */
  function add(state, tr, cfg) {
    var v = state.addView;
    var body = v === 'ready' ? '<div id="add-box"></div>'
      : v === 'signin' ? '<section class="card failure" role="alert"><h3>' + esc(tr('project.expired.title')) + '</h3><p>' + esc(tr('add.signin')) + '</p><a class="btn main" data-action="login" href="' + esc(cfg.loginUrl || '#') + '">' + esc(tr('project.expired.button')) + '</a></section>'
      : v === 'public' ? '<section class="card failure" role="alert"><h3>' + esc(tr('add.public.title')) + '</h3><p>' + esc(tr('add.public.text')) + '</p><ol class="how"><li>' + esc(tr('add.public.step1')) + '</li><li>' + esc(tr('add.public.step2')) + '</li></ol><p class="hint">' + esc(tr('add.public.free')) + '</p><div class="row">'
        + link('https://github.com/' + encodeURIComponent(M.ownerOf(state)) + '/' + encodeURIComponent(state.project.name) + '/settings#danger-zone', 'btn main', tr('add.public.open')) + '<button type="button" class="btn" data-action="add-retry">' + esc(tr('add.public.check')) + '</button></div></section>'
      : v === 'failed' || v === 'gone' ? '<section class="card failure" role="alert"><p>' + esc(tr(v === 'gone' ? 'add.gone' : 'err.network')) + '</p><button type="button" class="btn main" data-action="add-retry">' + esc(tr('project.check.retry')) + '</button></section>'
      : '<p class="checking" role="status">' + esc(tr('add.checking')) + '</p>';
    return '<h2>' + esc(tr(state.screen === 'wish' ? 'add.wish' : 'add.file')) + '</h2>' + problem(state, tr) + body + nav(tr, { back: true });
  }

  /** 0.14.0: whoever is not signed in begins here; an idea they came with waits behind it. Only a sign-in: what we may do in a project GitHub asks about when the first one is made, and it is said here before. */
  function signin(state, tr, cfg) {
    var site = String(cfg.siteUrl || '').replace(/\/+$/, '');
    return '<h2>' + esc(tr('signin.title')) + '</h2><p class="lead">' + esc(tr('signin.lead')) + '</p>' + problem(state, tr)
      + '<p class="hint rights">' + esc(tr('signin.rights')) + (site ? ' ' + link(site + '/security', '', tr('project.rights.more'), ' hreflang="en"') : '') + '</p><p class="hint">' + esc(tr('signin.stays')) + '</p><a class="btn main wide" data-action="login" href="' + esc(cfg.loginUrl || '#') + '">' + esc(tr('project.login')) + '</a>'
      + '<p class="hint">' + esc(tr('signin.needs')) + ' ' + link(M.PRICE_URLS.claude, 'link', tr('price.claude')) + ' ' + link(M.PRICE_URLS.github, 'link', tr('price.github')) + '</p><p class="hint">' + esc(tr('build.sameAccount')) + ' ' + link(PR.SIGNUP_URL, 'link', tr('project.account')) + '</p>';
  }
  function asksSignin(state, cfg) { return (cfg || {}).signInFirst === true && !state.login && state.screen === 'build' && !state.returning && !state.offline; }

  /** The page was loaded again and our server did not even say who is signed in: nothing is known about the project, so nothing is claimed about it. Everything is asked again, the sign-in too. */
  function offline(state, tr) { return '<section class="card failure" role="alert"><p>' + esc(tr('err.network')) + '</p><button type="button" class="btn main" data-action="retry-gate">' + esc(tr('project.check.retry')) + '</button></section>'; }

  /** T261: the choice of the AI of a project somebody came back to: what waits in it is on GitHub, and they may have meant another one. */
  function aiPage(state, tr, cfg) {
    var other = FN.other(state, HELP, tr), at = 'https://github.com/' + encodeURIComponent(M.ownerOf(state)) + '/' + encodeURIComponent(state.project.name);
    return ai(state, tr, cfg) + (other && '<div id="came-back-ways"><div class="row">' + link(at, 'btn', tr('building.ai.project')) + '</div>' + other + '</div>');
  }

  var SCREEN = { build: build, project: project, ai: aiPage, building: building, file: add, wish: add };

  /** @param {object} state see WizardModel.initialState @param {object} dict catalog of one language (locales/<lang>/wizard.json) @param {object} cfg config.json + `loginUrl` */
  function render(state, dict, cfg) {
    var tr = makeTr(dict), c = cfg || {}, back = state.copilotReturn ? NT.copilotReturnKeys(state.copilotReturn) : null; // T71g: the stand-alone page of the tab GitHub sent the person back to (no sign-in, no stepper)
    if (back) return '<section class="screen" id="screen-copilot-return"><h2>' + esc(tr(back.title)) + '</h2><p class="lead" role="status">' + esc(tr(back.text)) + '</p></section>';
    if (state.gate) return '<section class="screen" id="screen-gate">' + IV.gate(state, { esc: esc, tr: tr, link: link, siteUrl: c.siteUrl, email: c.contactEmail, lang: state.lang }) + '</section>';
    if (asksSignin(state, c)) return '<section class="screen" id="screen-signin">' + signin(state, tr, c) + '</section>';
    return '<section class="screen" id="screen-' + state.screen + '">' + (state.offline && state.screen !== 'build' ? offline : SCREEN[state.screen])(state, tr, c) + '</section>';
  }

  /** T283 (#1644): the page "Connections", which lies beside the steps in a place of its own. */
  function links(state, dict, cfg) { return CN.render(state, makeTr(dict), cfg || {}, HELP); }

  /** T222: the two documents of the operator under every screen, and where to write when somebody is stuck (#91 of the outside check). They are only in English, so another language says so; a wizard without a website of its own has none. */
  function legal(state, tr, cfg) {
    var site = String((cfg || {}).siteUrl || '').replace(/\/+$/, ''), mail = String((cfg || {}).contactEmail || '');
    return site ? (/^[\w.+-]+@[\w-]+(?:\.[\w-]+)+$/.test(mail) ? '<a href="mailto:' + esc(mail) + '">' + esc(mail) + '</a> <span>' + esc(tr('legal.answer')) + '</span> ' : '') + link(site + '/privacy', '', tr('legal.privacy'), ' hreflang="en"') + ' ' + link(site + '/terms', '', tr('legal.terms'), ' hreflang="en"') : '';
  }

  /** Every catalog key the renderer may ask for (a test pins that each exists in all languages). */
  function usedKeys(src) {
    var keys = {};
    String(src).replace(/tr\('([A-Za-z0-9_.-]+)'/g, function (m, k) { keys[k] = 1; return m; });
    String(src).replace(/(?:label|hint): '([a-z]+\.[A-Za-z0-9_.-]+)'/g, function (m, k) { keys[k] = 1; return m; });
    return Object.keys(keys);
  }

  return { render: render, access: PR.access, link: link, links: links, legal: legal, esc: esc, makeTr: makeTr, usedKeys: usedKeys };
});

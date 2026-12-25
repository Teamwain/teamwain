// wizard/js/render.js — the pure function `render(state, dict, cfg)` -> an HTML string of the current screen (T28c, #467). No DOM, no network, no storage.
// Every value from the state is escaped; a link is shown only when it is a plain https link. The starting code field is `type=password`, `autocomplete=off` and never gets a `value`.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./model.js'), require('./notoken.js'), require('./server.js'), require('./budget.js'), require('./build.js'), require('./claude-steps.js'), require('./invite.js'), require('./langs.js'), require('./pages.js'));
  else root.WizardRender = factory(root.WizardModel, root.WizardNoToken, root.WizardServer, root.WizardBudget, root.WizardBuild, root.WizardClaudeSteps, root.WizardInvite, root.WizardLangs, root.WizardPages);
})(typeof self !== 'undefined' ? self : this, function (M, NT, SV, BG, BD, CS, IV, L, PG) {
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
  function fieldError(state, tr, name) {
    var code = state.errors && state.errors[name];
    return code ? '<p class="err" id="err-' + name + '" role="alert">' + esc(tr('err.field.' + code)) + '</p>' : '';
  }
  function describedBy(state, name, hintId) {
    var ids = [];
    if (hintId) ids.push(hintId);
    if (state.errors && state.errors[name]) ids.push('err-' + name);
    return ids.length ? ' aria-describedby="' + ids.join(' ') + '"' : '';
  }
  function input(state, tr, o) {
    var invalid = state.errors && state.errors[o.name] ? ' aria-invalid="true"' : '';
    var tag = o.area
      ? '<textarea id="f-' + o.name + '" data-field="' + o.name + '" rows="3" maxlength="' + (o.max || 300) + '"' + invalid + describedBy(state, o.name, o.hint ? 'hint-' + o.name : '') + '>' + esc(o.value) + '</textarea>'
      : '<input id="f-' + o.name + '" data-field="' + o.name + '" type="' + (o.type || 'text') + '"' + (o.type === 'password' ? ' autocomplete="off" autocapitalize="off" spellcheck="false"' : ' autocomplete="off"')
        + (o.type === 'password' ? '' : ' value="' + esc(o.value) + '"') + (o.placeholder ? ' placeholder="' + esc(o.placeholder) + '"' : '') + invalid + describedBy(state, o.name, o.hint ? 'hint-' + o.name : '') + '>';
    return '<div class="field"><label for="f-' + o.name + '">' + esc(tr(o.label)) + '</label>' + (o.hint ? '<p class="hint" id="hint-' + o.name + '">' + esc(tr(o.hint)) + '</p>' : '') + tag + fieldError(state, tr, o.name) + '</div>';
  }
  function nav(tr, o) {
    return '<div class="nav">' + (o.back ? '<button type="button" class="quiet" data-action="back">' + esc(tr('nav.back')) + '</button>' : '<span></span>')
      + (o.next ? '<button type="button" class="' + (o.secondary ? 'ghost' : 'primary') + '" data-action="' + o.next + '"' + (o.disabled ? ' disabled' : '') + '>' + esc(tr(o.label || 'nav.next')) + '</button>' : '') + '</div>';
  }
  function problem(state, tr) { return state.problem ? '<p class="problem" role="alert">' + esc(tr(state.problem)) + '</p>' : ''; }

  /** A thin indicator "Step n of m" over the steps after the welcome screen (which has none). */
  function stepper(state, tr) {
    var steps = M.SCREENS.slice(1);
    var n = M.SCREENS.indexOf(state.screen);
    if (n < 1) return '';
    var track = steps.map(function (id, i) { return '<span' + (i < n ? ' class="on"' : '') + '></span>'; }).join('');
    return '<p class="count">' + esc(tr('step.of', { n: n, total: steps.length })) + '</p><div class="track" aria-hidden="true">' + track + '</div>';
  }

  function intro(state, tr) {
    return '<h2>' + esc(tr('intro.title')) + '</h2><p class="lead">' + esc(tr('intro.lead')) + '</p><ul class="points"><li>' + esc(tr('intro.point1')) + '</li><li>' + esc(tr('intro.point2')) + '</li><li>' + esc(tr('intro.point3')) + '</li></ul>'
      + '<div class="field"><label for="f-lang">' + esc(tr('intro.lang')) + '</label><select id="f-lang" data-field="lang">' + L.options(state.lang) + '</select></div>' + nav(tr, { next: 'next', label: 'nav.start' });
  }

  function project(state, tr, cfg) {
    var p = state.project;
    var look = p.lookup || {};
    var main = mainAction(state, look);
    // T92r: `intro.lang` of a language a project cannot have says so; an invited person never sees the welcome screen, so it is here for them
    var note = state.guided && L.projectLang(state.lang) !== state.lang ? '<p class="hint" role="note">' + esc(tr('intro.lang')) + '</p>' : '';
    var out = '<h2>' + esc(tr('project.title')) + '</h2><p class="lead">' + esc(tr('project.lead')) + '</p>' + note + problem(state, tr);
    if (!state.login) return out + '<a class="primary btn" data-action="login" href="' + esc(cfg.loginUrl || '#') + '">' + esc(tr('project.login')) + '</a>' + nav(tr, { back: true });
    out += '<p class="signed">' + esc(tr('project.signedIn', { login: state.login })) + '</p>'
      + input(state, tr, { name: 'repoName', label: 'project.name.label', hint: 'project.name.hint', value: p.name });
    var nameOk = !M.repoProblem(p.name);
    var createUrl = nameOk ? M.createRepoUrl(cfg, state.login, p.name) : '';
    out += checkMessage(state, tr, cfg);
    out += '<section class="card">' + IV.turn(state, { esc: esc, tr: tr }, main === 'create') + '<h3>' + esc(tr('project.step1.title')) + '</h3>' + (look.exists ? '' : '<p>' + esc(tr('project.step1.text')) + '</p>')
      + (look.exists ? '<p class="ok">✓ ' + esc(tr('project.step1.done')) + '</p>' : createUrl ? link(createUrl, main === 'create' ? 'primary btn' : 'ghost btn', tr('project.step1.button'), ' data-action="open-create"') : '<button type="button" class="primary" disabled>' + esc(tr('project.step1.button')) + '</button>')
      + (!look.exists && p.waiting ? '<p class="wait" role="status">' + esc(tr('project.waiting.repo')) + '</p>' : '') + '</section>';
    if (state.handover && look.installed === true && M.projectReady(look) && (main === 'file' || main === 'next')) out += '<section class="card"><h3>' + esc(tr('add.running.title')) + '</h3><p>' + esc(tr('add.running.text')) + '</p>' + addButtons(tr, true, 'add.wish', main === 'next') + '</section>';
    // T43: step 2 appears right after "Create the repository" (waiting), not only once the repository is visible: the app sees a PRIVATE repository only after it is installed on it
    if (look.exists || p.waiting) out += installCard(state, tr, look, main); else out += IV.later(state, { esc: esc, tr: tr });
    if (look.exists && typeof look.private === 'boolean') out += '<p class="hint" role="note">' + esc(tr(look.private ? 'project.privateWarning' : 'project.publicNote')) + '</p>';
    return out + nav(tr, { back: true, next: 'next', disabled: !M.projectReady(look), secondary: main !== 'next' && M.projectReady(look) });
  }

  /** The ONE orange button of the project screen (T85b): what the person has to do now. */
  function mainAction(state, look) {
    var p = state.project;
    if (p.expired) return 'expired';
    if (p.failures >= M.LOOKUP_FAIL_LIMIT) return 'retry';
    if (M.projectReady(look)) return state.handover && look.installed === true && look.aiConnected !== false ? 'file' : 'next'; // T73f: a finished project = the person came back
    return look.installUrl && (look.exists || p.waiting) ? 'install' : 'create';
  }

  /** Step 2: install the app (with the repository preselected when it is visible; else the person picks it), or ask to narrow an app that sees everything. */
  function installCard(state, tr, look, main) {
    var name = state.project.name;
    if (M.scopeTooWide(look)) {
      return '<section class="card failure" role="alert"><h3>' + esc(tr('project.scopeAll.title')) + '</h3><p>' + esc(tr('project.scopeAll.text', { repo: name })) + '</p>'
        + link(M.installSettingsUrl(look.installationId), main === 'expired' || main === 'retry' ? 'ghost btn' : 'primary btn', tr('project.scopeAll.button')) + '<p class="wait" role="status">' + esc(tr('project.waiting.scope')) + '</p></section>';
    }
    var head = '<section class="card">' + IV.turn(state, { esc: esc, tr: tr }, main === 'install') + '<h3>' + esc(tr('project.step2.title')) + '</h3>';
    if (M.projectReady(look)) return head + '<p class="ok">✓ ' + esc(tr('project.ready')) + '</p></section>';
    return head + '<p>' + esc(look.exists ? tr('project.step2.text') : tr('project.step2.textPick', { repo: name })) + '</p>'
      + link(look.installUrl, main === 'install' ? 'primary btn' : 'ghost btn', tr('project.step2.button'), ' data-action="open-install"', true) + '<p class="wait" role="status">' + esc(tr('project.waiting.app')) + '</p></section>';
  }

  /** Visible failure of the check (never swallowed): an expired sign-in -> link to sign in again; 3 failed checks in a row -> the reason and "Try again". */
  function checkMessage(state, tr, cfg) {
    var p = state.project;
    if (p.expired) {
      return '<section class="card failure" role="alert"><h3>' + esc(tr('project.expired.title')) + '</h3><p>' + esc(tr('project.expired.text')) + '</p>'
        + '<a class="primary btn" data-action="login" href="' + esc(cfg.loginUrl || '#') + '">' + esc(tr('project.expired.button')) + '</a></section>';
    }
    if (p.failures >= M.LOOKUP_FAIL_LIMIT) {
      return '<section class="card failure" role="alert"><p>' + esc(tr('project.check.failed', { reason: p.reason || 'network' })) + '</p>'
        + '<button type="button" class="primary" data-action="retry-lookup">' + esc(tr('project.check.retry')) + '</button></section>';
    }
    return '';
  }

  function build(state, tr, cfg) { return BD.render(state, tr, cfg, { esc: esc, link: link, nav: nav, problem: problem }); }

  /**
   * T71d (#649): the foldable "No token (recommended)" section under the provider choice: the steps of the chosen provider (a Jules card is always informational, it has no choice card),
   * for Claude the generated task text with a Copy button. Copilot has a button that asks the Worker for a one-use link (relay, T71f). Texts: catalog keys `notoken.*`.
   */
  function noToken(state, tr, cfg) {
    var plan = NT.noTokenPlan(state.ai.choice, { backendUrl: cfg && cfg.backendUrl, repo: state.login && state.project.name ? state.login + '/' + state.project.name : '', tr: tr });
    if (!plan) return '';
    var steps = plan.steps.map(function (k) { return '<li>' + esc(tr(k, plan.vars)) + '</li>'; }).join('');
    var verify = plan.verifyKey ? '<p class="hint">' + esc(tr('notoken.verify')) + '</p>' : '';
    var copy = '';
    if (plan.provider === 'claude') {
      if (plan.appUrl) copy += link(plan.appUrl, 'ghost btn', tr('notoken.claude.app'));
      if (plan.copyText) {
        copy += '<label for="notoken-text">' + esc(tr('notoken.text.label')) + '</label><textarea id="notoken-text" class="notoken-text" readonly rows="5">' + esc(plan.copyText) + '</textarea>'
          + '<button type="button" class="ghost" data-action="copy-notoken-text">' + esc(tr('notoken.copy')) + '</button>'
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
      + '<button type="button" class="ghost btn" data-action="' + plan.authorizeAction + '"' + (state.copilotBusy || state.copilotAllowed ? ' disabled' : '') + '>' + esc(state.copilotAllowed ? tr('notoken.copilot.allowedBtn') : tr('notoken.copilot.authorize')) + '</button>'
      + (state.notokenNote ? '<p class="hint" role="status">' + esc(tr(state.notokenNote)) + '</p>' : '')
      + '<p>' + esc(tr('ai.copilot.need.config')) + '</p><label for="notoken-copilot">' + esc(tr('notoken.copilot.snippet')) + '</label><textarea id="notoken-copilot" class="notoken-text" readonly rows="9">' + esc(plan.snippet) + '</textarea></section>';
  }

  var MANUAL_KEYS = { off: 'server.token.manual.off', 'app-permission': 'server.token.manual.app-permission', forbidden: 'server.token.manual.forbidden', error: 'server.token.manual.error' };

  /** T69b2b: the "Get registration token" button (only with a known repository) and what came back. The token lives in `state.runnerToken` (memory only, dropped when the step is left). */
  function runnerToken(state, tr, repo) {
    if (!repo) return '';
    var v = state.runnerToken;
    var btn = '<p><button type="button" class="ghost btn" data-action="get-runner-token"' + (state.runnerBusy ? ' disabled' : '') + '>' + esc(tr('server.token.button')) + '</button></p>';
    if (!v) return btn;
    var note = state.runnerNote ? '<p class="hint" role="status">' + esc(tr(state.runnerNote)) + '</p>' : '';
    if (v.kind === 'token') {
      return btn + '<label for="runner-token">' + esc(tr('server.token.label')) + '</label><input id="runner-token" class="notoken-text" type="text" readonly autocomplete="off" value="' + esc(v.token) + '">'
        + '<button type="button" class="ghost" data-action="copy-runner-token">' + esc(tr('server.token.copy')) + '</button>'
        + '<p class="hint">' + esc(tr(SV.expiryTime(v.expiresAt) ? 'server.token.valid' : 'server.token.validNoTime', { time: SV.expiryTime(v.expiresAt) })) + '</p>' + note;
    }
    return btn + '<p class="hint" role="status">' + esc(tr(MANUAL_KEYS[v.reason] || MANUAL_KEYS.error)) + '</p>';
  }

  /**
   * T69b1 (#670): "Do you have a server (Linux)?" under the "no token" block: a Yes/No switch, the steps, and the one command in a readonly textarea with a Copy button. Nothing is stored or sent.
   * Texts: catalog keys `server.*`; the plan comes from server.js (no command for an invalid repository).
   */
  function server(state, tr) {
    var repo = state.login && state.project.name ? state.login + '/' + state.project.name : '';
    var has = state.hasServer === 'yes' ? true : state.hasServer === 'no' ? false : null;
    var plan = SV.serverPlan({ repo: repo, hasServer: has, lang: state.lang });
    var pick = ['yes', 'no'].map(function (k) {
      var on = state.hasServer === k;
      return '<label class="card choice' + (on ? ' on' : '') + '"><input type="radio" name="hasServer" data-field="hasServer" value="' + k + '"' + (on ? ' checked' : '') + '><span class="ct">' + esc(tr('server.' + k)) + '</span></label>';
    }).join('');
    var steps = plan.steps.length ? '<ol class="how">' + plan.steps.map(function (k) { return '<li>' + esc(tr(k, plan.vars)) + '</li>'; }).join('') + '</ol>' : '';
    var rel = plan.releaseUrl ? '<p>' + link(plan.releaseUrl, 'ghost btn', tr('server.release', plan.vars)) + '</p>' : '';
    var cmd = plan.command
      ? '<label for="server-command">' + esc(tr('server.command.label')) + '</label><textarea id="server-command" class="notoken-text" readonly rows="3">' + esc(plan.command) + '</textarea>'
        + '<button type="button" class="ghost" data-action="copy-server-command">' + esc(tr('server.copy')) + '</button>'
        + (state.serverNote ? '<p class="hint" role="status">' + esc(tr(state.serverNote)) + '</p>' : '')
      : '';
    return '<section class="card server"><h3>' + esc(tr('server.title')) + '</h3><p class="hint">' + esc(tr('server.lead')) + '</p><div class="cards two">' + pick + '</div>' + steps + rel + cmd + (has === true ? runnerToken(state, tr, plan.command ? repo : '') : '') + '</section>';
  }

  /** The "Finish with Claude" link: a new Claude chat with the message written (the same one on the last step and on "Open Claude again"). */
  function claudeUrlOf(state, tr, cfg) {
    if (!M.aiWindowOf(state)) return ''; // T50h: no message without the hours
    var when = M.claudeWhen(state, tr('ai.claude.when.day'), tr('ai.claude.when.night'), tr('ai.claude.when.always'));
    return M.claudeLink(cfg.claudeUrl, M.claudeMessage(tr('ai.claude.message'), state.login, state.project.name, when));
  }

  /** T50h (#896): when Teamwain works: two fields "from" / "to" in whole hours, or "any time". Nothing is preselected and no hours are recommended. */
  function hours(state, tr) {
    if (state.hours !== true) { // the two choices the released template knows (model.js, aiWindowOf)
      var named = M.WINDOWS_NAMED.map(function (k) {
        var on = state.ai.window === k;
        return '<label class="card choice' + (on ? ' on' : '') + '"><input type="radio" name="aiWindow" data-field="aiWindow" value="' + k + '"' + (on ? ' checked' : '') + '><span class="ct">' + esc(k === 'day' ? tr('ai.window.day') : tr('ai.window.always')) + '</span></label>';
      }).join('');
      return '<h3 id="window-title">' + esc(tr('ai.window.title')) + '</h3><div class="cards two" role="group" aria-labelledby="window-title">' + named + '</div><p class="hint">' + esc(tr('ai.window.zone', { tz: M.timezoneOf(state.tz) })) + '</p>';
    }
    var w = state.ai.window, f = M.windowFields(w), same = f.from !== '' && f.from === f.to;
    var pick = function (name, id, key, first, value) {
      var opts = '<option value="">' + esc(tr('ai.window.pick')) + '</option>';
      for (var h = first; h < first + 24; h++) opts += '<option value="' + h + '"' + (String(h) === value ? ' selected' : '') + '>' + h + ':00</option>';
      return '<div><label for="' + id + '">' + esc(tr(key)) + '</label><select id="' + id + '" data-field="' + name + '" aria-describedby="window-hint' + (same ? ' window-same' : '') + '"' + (same ? ' aria-invalid="true"' : '') + '>' + opts + '</select></div>';
    };
    return '<h3 id="window-title">' + esc(tr('ai.window.title')) + '</h3><div role="group" aria-labelledby="window-title"><div class="cards two">'
      + pick('windowFrom', 'f-window-from', 'ai.window.from', 0, f.from) + pick('windowTo', 'f-window-to', 'ai.window.to', 1, f.to) + '</div>'
      + (same ? '<p class="err" id="window-same" role="alert">' + esc(tr('ai.window.same')) + '</p>' : '')
      + '<div class="cards"><label class="card choice' + (w === 'always' ? ' on' : '') + '"><input type="checkbox" id="f-window-always" data-field="windowAlways"' + (w === 'always' ? ' checked' : '') + '><span class="ct">' + esc(tr('ai.window.always')) + '</span></label></div>'
      + '<p class="hint" id="window-hint">' + esc(tr('ai.window.hint', { tz: M.timezoneOf(state.tz) })) + '</p></div>';
  }

  /**
   * The last step (T50b): the person picks the AI; the page ends with ONE button, a link that opens the one place where the person finishes the connection.
   * Claude: a new Claude chat with the message already written (`?q=`). T59a (#589): ChatGPT (Codex) and Copilot: the GitHub page of the new repository (run "Codex login" / switch the Copilot agent on).
   * It is a real link (target=_blank), so the browser opens the tab at once (no popup block); the glue (`finish-claude` / `finish-provider`) starts the installation at the same click. No token is typed here.
   */
  function ai(state, tr, cfg) {
    var a = state.ai;
    var soon = cfg.aiSoon || NT.SOON_CHOICES; // `cfg.aiSoon` = override for the tests of the kept paths
    var claude = a.choice === 'claude';
    var pick = NT.AI_CARDS.filter(function (k) { return soon.indexOf(k) >= 0 || M.AIS.indexOf(k) >= 0; }).map(function (k) {
      if (soon.indexOf(k) >= 0) return '<label class="card choice soon"><input type="radio" name="ai" value="' + k + '" disabled><span class="ct">' + esc(tr('ai.' + k + '.title')) + '</span><span class="cx">' + esc(tr('ai.soon.badge')) + '</span></label>';
      var on = a.choice === k;
      return '<label class="card choice' + (on ? ' on' : '') + '"><input type="radio" name="ai" data-field="aiChoice" value="' + k + '"' + (on ? ' checked' : '') + '><span class="ct">' + esc(tr('ai.' + k + '.title')) + '</span><span class="cx">' + esc(tr('ai.' + k + '.text')) + '</span></label>';
    }).join('');
    var key = claude ? 'finish' : 'finish.' + a.choice; // ai.finish.* (Claude) / ai.finish.chatgpt.* / ai.finish.copilot.*
    // T83a (#812): an unfinished draft may still hold a choice that is "coming soon" now: no button and nothing technical until the person takes Claude
    if (soon.indexOf(a.choice) >= 0) {
      return '<h2>' + esc(tr('ai.finish.title')) + '</h2><p class="lead">' + esc(tr('ai.soon.pick')) + '</p>' + problem(state, tr) + '<div class="cards two">' + pick + '</div>' + nav(tr, { back: true });
    }
    // T83a: the project was already started with another AI (app.js): no success, no retry, one way out
    if (state.problem === 'err.otherAi') {
      return '<h2>' + esc(tr('ai.finish.title')) + '</h2>' + problem(state, tr) + '<button type="button" class="primary" data-action="new-project">' + esc(tr('ai.otherAi.button')) + '</button>' + nav(tr, { back: true });
    }
    var url, action;
    var need = claude && !M.aiWindowOf(state); // T50h: without the hours nothing can be finished, and the page says why
    var off = ' disabled' + (need ? ' aria-describedby="window-need"' : '');
    var body = '';
    if (claude) {
      body = hours(state, tr); // no link: Claude opens on the next page, once the project is installed (claude-steps.js)
    } else {
      url = M.providerLink(a.choice, state.login, state.project.name);
      action = ' data-action="finish-provider"';
    }
    body += (claude && state.problem ? '' : claude && state.starting ? '<button type="button" class="primary finish" disabled aria-busy="true">' + esc(tr('ai.finish.starting')) + '</button><p class="sr" role="status">' + esc(tr('ai.finish.starting')) + '</p>' : claude && claudeUrlOf(state, tr, cfg) ? '<button type="button" class="primary finish" data-action="finish-claude">' + esc(tr('ai.finish.button')) + '</button>' : url ? link(url, (state.problem ? 'ghost' : 'primary') + ' btn finish', tr('ai.' + key + '.button'), action, false, M.LIMITS.claudeUrl) : '<button type="button" class="' + (state.problem ? 'ghost' : 'primary') + ' finish"' + off + '>' + esc(tr('ai.' + key + '.button')) + '</button>')
      + (need ? '<p id="window-need"><strong>' + esc(tr('ai.window.need')) + '</strong></p>' : '')
      + '<p class="hint">' + esc(tr('ai.' + key + '.hint')) + '</p>'
      // T50e (#533): the click already opened the next tab; when the installation could not start, say what to do and offer to try again WITHOUT a second new tab (a button, not the link)
      + (state.problem ? '<section class="card retry" role="group"><p>' + esc(tr('ai.' + key + '.failed')) + '</p>' + (state.problem === 'err.expired' ? '<a class="primary btn" data-action="login" href="' + esc(cfg.loginUrl || '#') + '">' + esc(tr('project.expired.button')) + '</a>' : '<button type="button" class="primary" data-action="retry-finish"' + (need ? off : '') + '>' + esc(tr('ai.finish.retry')) + '</button>') + '</section>' : '');
    // T78c (#729): the money / public-project warning is always visible; everything technical sits in one closed block (`state.itOpen` keeps it open across repaints)
    var forIt = '<details class="card for-it" id="for-it"' + (state.itOpen ? ' open' : '') + '><summary>' + esc(tr('ai.advanced')) + '</summary>' + noToken(state, tr, cfg) + server(state, tr) + BG.renderBudget(state, tr) + '</details>';
    return '<h2>' + esc(tr('ai.' + key + '.title')) + '</h2><p class="lead">' + esc(tr('ai.' + key + '.lead')) + '</p>' + problem(state, tr) + '<div class="cards two">' + pick + '</div>' + copilotNeed(state, tr, cfg) + body
      + '<p class="hint billing" role="note">' + esc(tr('ai.billing')) + '</p>' + forIt
      + nav(tr, { back: true });
  }

  /** T73f (#844): "Add a file" and "Write the first wish"; the main one is what the person asked for. */
  function addButtons(tr, file, wishKey, quiet) {
    var one = function (action, key, main) { return '<button type="button" class="' + (main ? 'primary' : 'ghost') + '" data-action="' + action + '">' + esc(tr(key)) + '</button>'; };
    var add = one('add-file', 'add.file', file && !quiet), wish = one('add-wish', wishKey || 'building.ai.wish', !file);
    return '<div class="row">' + (file ? add + wish : wish + add) + '</div>';
  }

  /** T73f: the screens `file` and `wish`. The page itself is put into #add-box by predat.js once the sign-in is checked. */
  function add(state, tr, cfg) {
    var v = state.addView;
    var body = v === 'ready' ? '<div id="add-box"></div>'
      : v === 'signin' ? '<section class="card failure" role="alert"><h3>' + esc(tr('project.expired.title')) + '</h3><p>' + esc(tr('add.signin')) + '</p><a class="primary btn" data-action="login" href="' + esc(cfg.loginUrl || '#') + '">' + esc(tr('project.expired.button')) + '</a></section>'
      : v === 'public' ? '<section class="card failure" role="alert"><h3>' + esc(tr('add.public.title')) + '</h3><p>' + esc(tr('add.public.text')) + '</p><ol class="how"><li>' + esc(tr('add.public.step1')) + '</li><li>' + esc(tr('add.public.step2')) + '</li></ol><p class="hint">' + esc(tr('add.public.free')) + '</p><div class="row">'
        + link('https://github.com/' + encodeURIComponent(state.login) + '/' + encodeURIComponent(state.project.name) + '/settings#danger-zone', 'primary btn', tr('add.public.open')) + '<button type="button" class="ghost" data-action="add-retry">' + esc(tr('add.public.check')) + '</button></div></section>'
      : v === 'failed' || v === 'gone' ? '<section class="card failure" role="alert"><p>' + esc(tr(v === 'gone' ? 'add.gone' : 'err.network')) + '</p><button type="button" class="primary" data-action="add-retry">' + esc(tr('project.check.retry')) + '</button></section>'
      : '<p class="wait" role="status">' + esc(tr('add.checking')) + '</p>';
    return '<h2>' + esc(tr(state.screen === 'wish' ? 'add.wish' : 'add.file')) + '</h2>' + problem(state, tr) + body + nav(tr, { back: true });
  }

  /** T80f (#751): the card of the `ai` step. Waiting = what to do in the Claude tab (after a long wait also a calm help, never an error); connected = the first wish; sign-in over = where the AI will be heard if the message was sent, and Claude again if it was not. */
  function aiCard(state, tr, cfg, step, allDone) {
    var file = M.withFile(state), ready = CS.installed(state.progress && state.progress.steps);
    var parts = { esc: esc, tr: tr, link: function (u, c, t) { return link(u, c, t, '', false, M.LIMITS.claudeUrl); }, claudeUrl: claudeUrlOf(state, tr, cfg), projectUrl: state.issueUrl || M.repoIssuesUrl(state.login, state.project.name), loginUrl: cfg.loginUrl || '#', stopped: state.checkHelp === 'stopped', main: !ready, turn: IV.turn(state, { esc: esc, tr: tr }, true) };
    if (state.aiExpired && !ready) return CS.signIn(parts);
    var help = CS.trouble(parts, state.checkHelp || (state.aiSlow && !ready ? 'slow' : ''));
    if (!step) return help + (state.handover && allDone ? '<section class="card">' + addButtons(tr, file) + '</section>' : ''); // an AI connected without the step `ai`
    if (step.state === 'done') {
      return '<section class="card" role="status">' + (state.guided && !file ? IV.building(state, { esc: esc, tr: tr, steps: state.progress.steps }).more : '<p class="ok">✓ ' + esc(tr(file ? 'add.connected' : 'building.ai.done')) + '</p>') + (state.handover ? addButtons(tr, file) : link(M.ideaUrl(state.login, state.project.name), 'primary btn', tr('building.ai.wish'))) + '</section>';
    }
    if (!ready) return help + CS.wait(parts);
    if (state.aiExpired) return '<section class="card" role="status"><p>' + esc(tr('building.ai.expired')) + '</p><div class="row">' + parts.link(parts.claudeUrl, 'ghost btn', tr('building.ai.again')) + link(parts.projectUrl, 'ghost btn', tr('building.ai.project')) + '</div>' + (state.handover && allDone ? addButtons(tr, file) : '') + '</section>';
    return help + '<section class="card">' + CS.guide(parts) + '<p role="status">' + esc(tr('building.ai.waiting')) + '</p><p class="hint">' + esc(tr('building.claude.apps')) + '</p>'
      + (state.aiSlow ? '<p class="hint" role="status">' + esc(tr('building.ai.slow')) + '</p>' : '') + '</section>';
  }

  /** T88d (#823): lock the main branch: only once the software is installed (the installation writes straight into the branch) and not for a private project (step 2 said why). GitHub does not tell this page the result: the overview does. */
  function lockCard(state, tr, installed) {
    var url = M.lockUrl(state.login, state.project.name);
    if (!installed || !url || (state.project.lookup && state.project.lookup.private === true)) return '';
    return '<section class="card lock"><h3>' + esc(tr('building.lock.title')) + '</h3><p>' + esc(tr('building.lock.text')) + '</p><ol class="how"><li>' + esc(tr('building.lock.step1')) + '</li><li>' + esc(tr('building.lock.step2')) + '</li><li>' + esc(tr('building.lock.step3')) + '</li></ol><div class="row">'
      + '<a class="ghost btn" download="' + M.LOCK_FILE + '" href="' + esc(M.lockFileHref()) + '">' + esc(tr('building.lock.file')) + '</a>' + link(url, 'ghost btn', tr('building.lock.open')) + '</div></section>';
  }

  function building(state, tr, cfg) {
    var pr = state.progress, look = state.project.lookup || {};
    var list = pr && pr.steps ? M.visibleSteps(pr.steps) : [];
    var failed = list.some(function (s) { return s.state === 'failed'; });
    var allDone = list.length > 0 && list.every(function (s) { return s.id === 'ai' || s.state === 'done'; }); // the dashboard does not wait for the AI (T80f: a project without the mark is not broken)
    var ai = list.filter(function (s) { return s.id === 'ai'; })[0];
    var steps = list.map(function (s) {
      var st = ['pending', 'running', 'done', 'failed'].indexOf(s.state) >= 0 ? s.state : 'pending';
      return '<li class="' + st + '"><span>' + esc(tr('building.step.' + s.id)) + '</span><b>' + esc(tr('building.state.' + st)) + '</b></li>';
    }).join('');
    // the backend sends the dashboard address from the start (it is only the address it WILL have): the link appears when every step is done; T99b: never for a private project, on free GitHub the page does not exist
    var failure = failed ? '<section class="card failure" role="alert"><h3>' + esc(tr('building.failed.title')) + '</h3><p>' + esc(tr('building.failed.text')) + '</p>'
      + link(state.issueUrl || M.repoIssuesUrl(state.login, state.project.name), 'primary btn', tr('building.failed.help')) + '</section>' : '';
    var own = IV.building(state, { esc: esc, tr: tr, steps: list, failed: failed, installed: CS.installed(list), file: M.withFile(state) }) || { head: '<h2>' + esc(tr('building.title')) + '</h2><p class="lead">' + esc(tr('building.lead')) + '</p>', list: '' };
    return own.head + problem(state, tr) + '<ul class="progress" role="status" aria-live="polite">' + (own.list || steps) + '</ul>' + failure + (failed ? '' : aiCard(state, tr, cfg, ai, allDone) + (ai && ai.state !== 'done' && !state.aiExpired ? '' : (CS.installed(list) ? PG.card(state, { esc: esc, tr: tr, link: link }) : '') + lockCard(state, tr, CS.installed(list))))
      + (allDone && pr.pulpitUrl && look.private === true ? '<p class="hint" role="note">' + esc(tr('building.pulpit.private')) + '</p>' : allDone && pr.pulpitUrl ? link(pr.pulpitUrl, state.handover || (ai && !(state.aiExpired && ai.state !== 'done')) ? 'ghost btn' : 'primary btn', tr('building.pulpit')) : '') + (state.issueUrl && !(ai && ai.state !== 'done' && state.aiExpired) && !state.checkHelp ? '<p>' + link(state.issueUrl, 'ghost btn', tr('building.issue')) + '</p>' : '');
  }

  var SCREEN = { intro: intro, project: project, build: build, ai: ai, building: building, file: add, wish: add };

  /** @param {object} state see WizardModel.initialState @param {object} dict catalog of one language (locales/<lang>/wizard.json) @param {object} cfg config.json + `loginUrl` */
  function render(state, dict, cfg) {
    var tr = makeTr(state.guided ? IV.texts(dict) : dict), c = cfg || {}, back = state.copilotReturn ? NT.copilotReturnKeys(state.copilotReturn) : null; // T71g: the stand-alone page of the tab GitHub sent the person back to (no sign-in, no stepper)
    if (back) return '<section class="screen" id="screen-copilot-return"><h2>' + esc(tr(back.title)) + '</h2><p class="lead" role="status">' + esc(tr(back.text)) + '</p></section>';
    if (state.gate) return '<section class="screen" id="screen-gate">' + IV.gate(state, { esc: esc, tr: tr, link: link, siteUrl: c.siteUrl, email: c.contactEmail, lang: state.lang }) + '</section>';
    return (state.guided ? IV.steps(state, { esc: esc, tr: tr, steps: M.visibleSteps(state.progress && state.progress.steps) }) : stepper(state, tr)) + '<section class="screen" id="screen-' + state.screen + '">' + SCREEN[state.screen](state, tr, c) + '</section>';
  }

  /** Every catalog key the renderer may ask for (a test pins that each exists in all languages). */
  function usedKeys(src) {
    var keys = {};
    String(src).replace(/tr\('([A-Za-z0-9_.-]+)'/g, function (m, k) { keys[k] = 1; return m; });
    String(src).replace(/(?:label|hint): '([a-z]+\.[A-Za-z0-9_.-]+)'/g, function (m, k) { keys[k] = 1; return m; });
    return Object.keys(keys);
  }

  return { render: render, esc: esc, makeTr: makeTr, usedKeys: usedKeys };
});

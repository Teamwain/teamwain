// wizard/js/claude-steps.js — the pieces of the last step "Connect Claude" (live test 24. 12. 2026, three steps T100b #1118): the button to Claude stays locked until the project is installed, and a picture shows what happens in Claude.
// Before, one click opened Claude and started the installation at the same time: a start that failed stayed unseen in the first tab and the hourly task had no file to read. Pure, no DOM, no network.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WizardClaudeSteps = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** CH52 (live 1. 1. 2027): Claude is in the account already, but only in the projects picked there, so it does not see the next one. GitHub shows the accounts first; the person picks the project themselves. */
  var CLAUDE_ON_GITHUB = 'https://github.com/apps/claude/installations/new';
  /** CH72 (live 2. 1. 2027): the numbers of the account and the project on GitHub, as our server put them into its own link; '' = not known. `kept` = what the draft remembers for this project (a page loaded again has no lookup). */
  function idsOf(name, lookup, kept) {
    var m = /[?&]target=(\d{1,15})&repo=(\d{1,15})$/.exec(String((lookup || {}).installUrl || ''));
    return m ? name + ':' + m[1] + ':' + m[2] : String(kept || '').indexOf(name + ':') === 0 ? kept : '';
  }
  /** The page of GitHub that lets Claude into ONE project: the account and the project already chosen there, one button is left. Without the numbers the person chooses both. */
  function allowUrl(ids) { var m = /^[\w.-]+:(\d{1,15}):(\d{1,15})$/.exec(ids || ''); return m ? CLAUDE_ON_GITHUB + '/permissions?suggested_target_id=' + m[1] + '&repository_ids[]=' + m[2] : CLAUDE_ON_GITHUB; }
  /** CH72: the project of a company. Claude does not see it until the company lets it in on GitHub, and it can only say so once the message is sent. So this comes first, before the button to Claude. */
  function allowFirst(o, company) {
    var tr = o.tr, esc = o.esc;
    return '<h2>' + esc(tr('building.allow.title')) + '</h2><p class="lead">' + esc(tr('building.allow.lead', { company: company, repo: o.name })) + '</p><p class="hint">' + esc(tr('building.allow.owner')) + '</p><div class="row">'
      + o.link(o.allowUrl, 'btn main', tr('building.claude.allow'), ' data-action="allow-claude"') + '<button type="button" class="btn" data-action="allow-claude">' + esc(tr('building.allow.done')) + '</button></div>';
  }
  /** The same way, small, for a company that has been there and did not finish it. */
  function allowNote(o) { return '<details class="help" id="claude-allow"><summary class="link">' + o.esc(o.tr('building.claude.allow')) + '</summary><p>' + o.esc(o.tr('building.claude.project', { repo: o.name })) + '</p><div class="row">' + o.link(o.allowUrl, 'btn', o.tr('building.claude.allow')) + '</div></details>'; }

  /** Where a person connects GitHub to Claude. Claude asks for it by itself, so the page offers it only as a help when nothing happens for long. */
  var GITHUB_CONNECTOR = 'https://claude.ai/customize/connectors/integration-github';

  /** true = the installation is proven done, so the message to Claude has something to work with. */
  function installed(steps) { return (steps || []).some(function (s) { return s && s.id === 'install' && s.state === 'done'; }); }

  /** The small picture of a chat: the message, the card of Claude with the button to press, and a question answered with a "yes" (T149). Only for the eyes (aria-hidden); the title and the lead say the same in words. */
  function picture(o) {
    return '<div class="chat-demo" aria-hidden="true"><div><span class="cd-message">' + o.esc(o.tr('building.claude.demo.message', { name: o.name })) + '</span>'
      + '<span class="cd-row"><span class="cd-ask">' + o.esc(o.tr('building.claude.demo.ask')) + '</span><span class="cd-answer">' + o.esc(o.tr('building.claude.demo.confirm')) + '</span></span>'
      + '<span class="cd-question">' + o.esc(o.tr('building.claude.demo.question')) + '</span><span class="cd-message cd-yes">' + o.esc(o.tr('building.claude.demo.yes')) + '</span></div></div>';
  }

  /** The main button. `o`: esc, tr, link(url, cls, text, attrs), claudeUrl ('' = the hours are not whole), ready, stopped, why (another reason to wait). Locked until the installation is done, so nobody can be faster than it, and the page says why. */
  function open(o) {
    var esc = o.esc, tr = o.tr;
    if (o.ready && o.claudeUrl) return o.link(o.claudeUrl, 'btn main', tr('building.claude.button'), ' data-action="open-claude"');
    var why = o.why || (o.ready ? 'ai.window.need' : o.stopped ? 'building.claude.locked' : 'building.claude.wait');
    return '<button type="button" class="btn main" disabled aria-describedby="claude-wait">' + esc(tr('building.claude.button')) + '</button><p class="hint" id="claude-wait" role="status">' + esc(tr(why)) + '</p>';
  }

  /** Claude may stop and ask before it connects the project (seen live, T149): the person has to know before they go there and while they wait. */
  function yes(o) { return '<p class="hint" id="claude-yes">' + o.esc(o.tr('building.claude.yes')) + '</p>'; }

  /** T278: which button to press there. Only advice for whoever has no account yet, so it goes away once Claude has been opened. */
  function account(o) { return '<p class="hint" id="claude-account">' + o.esc(o.tr('building.claude.account')) + '</p>'; }

  /** CH17: the setup files could not go straight into the project, so Claude would not find what it reads there. The page may not be able to see whether the person has confirmed them, so it says it and locks nothing. `url` = the change with the files, or (there is none) the summary of the installation, which says what to do. */
  function files(o, url) {
    if (!/^https:\/\/github\.com\//.test(url || '')) return '';
    var pr = /\/pull\/\d+$/.test(url);
    return '<section class="card soft" id="files-wait" role="note"><h3>' + o.esc(o.tr('building.files.title')) + '</h3><p>' + o.esc(o.tr(pr ? 'building.files.text' : 'building.files.none.text')) + '</p><div class="row">' + o.link(url, 'btn', o.tr(pr ? 'building.files.button' : 'building.files.none.button')) + '</div></section>';
  }

  /** After the click: the page waits for Claude and goes on by itself. */
  function waiting(o) {
    return '<div class="status"><span class="dot" aria-hidden="true"></span><p role="status">' + o.esc(o.tr('building.ai.waiting')) + '</p>' + o.link(o.claudeUrl, 'btn', o.tr('building.claude.again'), ' data-action="open-claude"') + '</div>';
  }

  /** CH5: a minute without the mark. The title says to look in Claude, here is the one button that leads there. */
  function asks(o) {
    return '<section class="card wait" role="status"><p>' + o.esc(o.tr('building.claude.yes')) + '</p>' + o.link(o.claudeUrl, 'btn main', o.tr('building.ai.again'), ' data-action="open-claude"') + '</section>';
  }

  /** CH5: said first on the next page, so whoever comes back from Claude sees that it worked. */
  function linked(o) { return '<p class="status linked" id="claude-linked" role="status"><span class="dot ok" aria-hidden="true"></span>' + o.esc(o.tr('building.claude.linked')) + '</p>'; }

  /** Under it, smaller: the two things Claude may be missing (this project, or GitHub at all), and the way to the project (an older one may lack the mark of the AI and work already). */
  function slow(o) {
    return '<section class="card soft"><p>' + o.esc(o.tr('building.claude.project', { repo: o.name })) + '</p><div class="row">' + o.link(o.allowUrl || CLAUDE_ON_GITHUB, 'btn', o.tr('building.claude.allow')) + '</div></section><section class="card soft"><p>' + o.esc(o.tr('building.claude.github')) + '</p><div class="row">' + o.link(GITHUB_CONNECTOR, 'btn', o.tr('building.claude.connect')) + o.overview + '</div></section>';
  }

  /** The way out of a project that does not work: a new one, the idea stays. */
  function another(o) { return '<button type="button" class="btn" data-action="new-project">' + o.esc(o.tr('ai.otherAi.button')) + '</button>'; }

  /** Mail or other applications connected in Claude: the project has a lock against them (templates/settings.json), so there is nothing to do (T126, #1277). One calm sentence, because this page cannot see them. */
  function apps(o) { return '<p class="hint" id="claude-apps">' + o.esc(o.tr('building.claude.apps')) + '</p>'; }

  /** Why the page does not know how far the project is, or that it takes long. `kind`: check = our server does not answer (asked again), stopped = no more questions until the person taps, slow = the installation runs unusually long. `o.main`: nothing else on the page is the main button, and nothing is known to be ready: once the page has stopped asking, a new project is a way on too (T100c: not before, a short outage is no reason to throw a project away). */
  function trouble(o, kind) {
    var esc = o.esc, tr = o.tr;
    if (['check', 'stopped', 'slow'].indexOf(kind) < 0) return '';
    return '<section class="card failure" role="alert"><p>' + esc(tr('building.trouble.' + kind)) + '</p><div class="row"><button type="button" class="' + (o.main ? 'btn main' : 'btn') + '" data-action="retry-progress">' + esc(tr('project.check.retry')) + '</button>'
      + o.link(o.projectUrl, 'btn', tr('building.issue')) + (o.main && kind === 'stopped' ? another(o) : '') + '</div></section>';
  }

  /** The sign-in ended before the installation was proven done: never Claude, only the way to sign in again. */
  function signIn(o) {
    var esc = o.esc, tr = o.tr;
    return '<section class="card failure" role="alert"><h3>' + esc(tr('project.expired.title')) + '</h3><p>' + esc(tr('add.signin')) + '</p><a class="btn main" data-action="login" href="' + esc(o.loginUrl) + '">' + esc(tr('project.expired.button')) + '</a></section>';
  }

  return { GITHUB_CONNECTOR: GITHUB_CONNECTOR, CLAUDE_ON_GITHUB: CLAUDE_ON_GITHUB, idsOf: idsOf, allowUrl: allowUrl, allowFirst: allowFirst, allowNote: allowNote, installed: installed, picture: picture, open: open, yes: yes, account: account, files: files, waiting: waiting, asks: asks, linked: linked, slow: slow, another: another, apps: apps, trouble: trouble, signIn: signIn };
});

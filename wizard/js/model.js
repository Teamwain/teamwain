// wizard/js/model.js — pure logic of the install wizard (T28c, #467): screens, the map "screen -> field of the install form", validation, the answers sent to the backend.
// No DOM, no network, no storage: the same file runs in the browser (window.WizardModel) and in the tests (CommonJS).
// Every answer of the wizard is a field of the issue form (core/setup/answers.mjs `QUESTIONS`, FORM_KEYS of issue-form.mjs); a test pins the map in both directions.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WizardModel = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var SCREENS = ['intro', 'project', 'build', 'ai', 'building'];
  var LANGS = ['en', 'cs', 'de'];
  var KINDS = ['web', 'app', 'tool'];
  var RECOMMENDED_KIND = 'web';
  var AIS = ['claude', 'chatgpt', 'copilot'];
  /** T50f (#535): when the hourly task works: `day` = 7-22 (the default), `always` = round the clock. The hours mirror AI_WINDOW_DAY of core/dispatch/ai-mode.mjs (a test keeps both the same). */
  var WINDOWS = ['day', 'always'];
  var WINDOW_DAY = { from: 7, to: 22 };
  /** Same shape as the schema of `project.timezone` of the Dispatcher timers: an IANA name such as `Europe/Prague` (it travels in the message, so only safe characters). */
  var TIMEZONE_RE = /^[A-Za-z][A-Za-z0-9_+\/-]{0,63}$/;
  /** T43: this many failed checks of the repository in a row = a visible message with "Try again" (nothing is swallowed silently). */
  var LOOKUP_FAIL_LIMIT = 3;
  /** T50b: `message` = the longest text of the "Finish with Claude" message (it travels in the URL of a new Claude chat); `claudeUrl` = the longest finished link (a message in Czech grows about 3x when encoded). */
  var LIMITS = { detail: 300, name: 40, text: 300, repo: 100, url: 300, message: 2000, claudeUrl: 8000 };
  /** T50b: the optional questions of the build screen (`''` = "not sure yet"); the devices answer is a word, the list comes from DEVICE_ANSWERS. */
  var AUDIENCES = ['me', 'family', 'team', 'public'];
  var DEVICE_ANSWERS = { computer: ['computer'], phone: ['iphone', 'android'], both: ['computer', 'iphone', 'android'] };
  var DATA_ANSWERS = ['none', 'shared'];
  /** The step of the progress the Claude path never fills (the AI is connected from the chat, no secret is stored): it is not shown and not waited for. */
  var HIDDEN_STEPS = ['secret'];

  /** Field of the issue form -> where the wizard gets it: a screen (the person answers) or `default` (a beginner default, never asked). Mirrors FORM_KEYS. */
  var FIELD_MAP = {
    projectLanguage: { screen: 'intro' },
    approvers: { default: '' },
    sessions: { screen: 'ai' },
    run: { default: 'actions' },
    deploy: { default: 'none' },
    notify: { default: 'none' },
    format: { default: undefined },
    build: { default: 'none' },
    trialIssue: { default: 'ano' },
    chat: { default: 'ne' },
    language: { default: undefined },
    collaborators: { default: 'ne' },
    design: { default: 'none' }, // T85b (#776): the look is not asked any more; `none` is known to every release of the template
    designDetail: { default: undefined },
  };
  /** What the wizard asks that is NOT its own field of the form: the repository name (the path of the backend; the app is named after it) and the idea (card, description, first success) - the idea travels INSIDE the form field `advisor` (see `advisorBlock`). */
  var EXTRA_FIELDS = { repo: 'project', name: 'project', kind: 'build', description: 'build', firstWin: 'build' };
  /** The form field that carries the idea: the result block of the advisor (`teamwain-profile/1`), pasted by the person or written from the build screen. The installation reads it with the existing parser. */
  var ADVISOR_FIELD = 'advisor';
  var BLOCK_MARKER = '<!-- teamwain-profile v1 -->';
  var RESULT_SCHEMA = 'teamwain-profile/1';
  var APP_NAME_MAX = 40;
  var TEXT_MAX = 300;
  /** Card -> profile of the catalog. The params below are the ones the rules of select.mjs turn back into the same profile (a test pins it): web -> R5, app -> R5 (T48a, #545: a beginner's mobile app is a web app that installs on the phone; #553), tool -> R8. */
  var PROFILE_BY_KIND = { web: 'web-pwa', app: 'web-pwa', tool: 'python-data' };
  /** T55 (#553): examples of the build screen (one click fills the description and the first success). Every one is a web-pwa without a backend or a token (a test asks the advisor rules); the texts live in the catalogs (`build.example.<id>.*`), the chips are text only (T85b: no emoji in the interface). */
  var EXAMPLES = ['booking', 'inventory', 'quiz', 'attendance', 'budget', 'catalog'];
  var SESSIONS = { claude: 'claude-routines', chatgpt: 'codex', copilot: 'github-copilot' };
  /** T59a (#589): the one GitHub page where a person finishes the connection of a provider WITHOUT chat (path inside the new repository): Codex = run the login workflow, Copilot = switch the cloud agent on. One source for the button and its test. */
  var PROVIDER_PAGES = { chatgpt: 'actions/workflows/codex-login.yml', copilot: 'settings/copilot/coding_agent' };
  /** The answer `aiMode` of the Claude path (core/dispatch/ai-mode.mjs AI_MODE_CHAT_TASK; a test keeps both the same). */
  var AI_MODE_CHAT_TASK = 'chat-task';
  /** T81a (#748): mirror of `claude.sonnet.name` in core/models/current.json (a test keeps both the same) - the model the "Finish with Claude" message asks for. */
  var CLAUDE_CHAT_MODEL = 'Sonnet 5.6';

  /** T55: the fields an example fills (`tr` = catalog lookup); the person may edit the text afterwards. null for an unknown id. The card is `web` and shared data `none`: no backend, no accounts. */
  function exampleFill(id, tr) {
    if (EXAMPLES.indexOf(id) < 0 || typeof tr !== 'function') return null;
    return { kind: 'web', data: 'none', description: trim(tr('build.example.' + id + '.description')), firstWin: trim(tr('build.example.' + id + '.firstWin')) };
  }

  function trim(v) { return String(v == null ? '' : v).trim(); }
  function hasControl(s) { return /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁩﻿]/.test(s); }

  /** https link without credentials, one token, within the limit (`max`, default LIMITS.url); '' when it is not one (same rule as safeUrl of core/design/brief.mjs, plus https only). */
  function safeUrl(text, max) {
    var v = trim(text);
    if (!v || v.length > (max || LIMITS.url) || /\s/.test(v) || hasControl(v)) return '';
    try {
      var u = new URL(v);
      return u.protocol === 'https:' && !u.username && !u.password && u.hostname.indexOf('.') > 0 ? u.href : '';
    } catch (e) { return ''; }
  }

  /** Repository name as GitHub accepts it: letters, digits, `.`, `_`, `-`; a suggestion from a free name. */
  function slug(text) {
    var s = trim(text).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').replace(/-{2,}/g, '-');
    return s.slice(0, LIMITS.repo);
  }
  function repoProblem(name) {
    var v = trim(name);
    if (!v) return 'empty';
    if (v.length > LIMITS.repo || !/^[A-Za-z0-9_.-]+$/.test(v) || /^\.+$/.test(v) || /\.git$/i.test(v)) return 'shape';
    return '';
  }

  /** The repository is checked, the app is installed AND limited to selected repositories (`scope` of the lookup). Anything else (also an unknown scope) does not let the person go on. */
  function projectReady(look) { return !!(look && look.exists && look.appInstalled && look.scope === 'selected'); }
  /** The app sees ALL repositories of the person: the wizard asks them to narrow it down to the one project. */
  function scopeTooWide(look) { return !!(look && look.appInstalled && look.scope === 'all'); }
  /** Settings of the installation on GitHub (a personal account; the id is a number from the lookup), '' when there is no valid id. */
  function installSettingsUrl(id) { return Number.isInteger(id) && id > 0 ? 'https://github.com/settings/installations/' + id : ''; }
  /** A fixed, harmless reason for the message "I cannot verify your repository (…)": the code of the backend, or the HTTP status, or `network`. Never a value of the request. */
  function checkReason(err) {
    var code = err && typeof err.code === 'string' && /^[A-Za-z0-9._-]{1,40}$/.test(err.code) ? err.code : '';
    if (code) return code;
    return err && Number.isInteger(err.status) && err.status > 0 ? 'HTTP ' + err.status : 'network';
  }
  /** Fresh state of the check of the repository (the name changed, "Try again", the check succeeded). */
  function freshCheck() { return { failures: 0, reason: '', expired: false }; }

  /** A pasted result block of the advisor (the parser reads it; it is never a description). */
  function isAdvisorBlock(text) { return String(text == null ? '' : text).indexOf('teamwain-profile') >= 0; }

  function buildProblem(b) {
    var out = {};
    if (KINDS.indexOf(b.kind) < 0) out.kind = 'empty';
    if (!trim(b.description)) out.description = 'empty';
    else if (isAdvisorBlock(b.description)) out.description = 'shape';
    else if (trim(b.description).length > LIMITS.text) out.description = 'long';
    if (trim(b.firstWin).length > LIMITS.text) out.firstWin = 'long';
    if (b.audience && AUDIENCES.indexOf(b.audience) < 0) out.audience = 'shape';
    if (b.devices && !Object.prototype.hasOwnProperty.call(DEVICE_ANSWERS, b.devices)) out.devices = 'shape';
    if (b.data && DATA_ANSWERS.indexOf(b.data) < 0) out.data = 'shape';
    return out;
  }

  /** The answers object of `POST /api/projects`: ONLY fields of the issue form (the backend refuses any other key), the idea inside `advisor`. */
  function buildAnswers(state) {
    var a = { projectLanguage: state.lang, sessions: SESSIONS[state.ai.choice] || SESSIONS.claude };
    Object.keys(FIELD_MAP).forEach(function (k) { if (FIELD_MAP[k].default !== undefined && !(k in a)) a[k] = FIELD_MAP[k].default; });
    if (state.ai.choice === 'claude') { a.aiMode = AI_MODE_CHAT_TASK; a.aiWindow = state.ai.window === 'always' ? 'always' : 'day'; a.timezone = timezoneOf(state.tz); } // T50g: the window and the time zone go into `ai.window` / `project.timezone` // T50e: "Finish with Claude" = the hourly chat task (the installation writes `ai.mode` into the config)
    var block = advisorBlock(state);
    if (block) a[ADVISOR_FIELD] = block; // the idea; the submit step lets the existing parser read it again before anything is sent
    return a;
  }
  /** A name the parser of the advisor accepts (letters, digits, space, hyphen; max 40): other characters become spaces. '' when nothing is left. */
  function appNameOf(text) {
    var n = trim(text).normalize('NFC').replace(/[^\p{L}\p{N} -]+/gu, ' ').replace(/\s+/g, ' ').replace(/^[ -]+|[ -]+$/g, '');
    return Array.from(n).slice(0, APP_NAME_MAX).join('').replace(/[ -]+$/, '');
  }
  /** The app is not named by the person: the name of the project (a pasted advisor block, kept in `build.name`, comes first). */
  function appNameFor(state) {
    var project = state.project && state.project.name;
    return appNameOf(state.build.name) || appNameOf(project) || (trim(project) ? 'App' : '');
  }
  /** One line of display text for the block: no control characters (a line break is a control character for the parser), shortened to the limit. */
  function lineOf(text) { return Array.from(trim(text).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]+/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, TEXT_MAX).join('').trim(); }

  /**
   * Params the rules turn into the profile of the card. The three answers the person may give (who uses it, on what, shared data) are used as given; an unanswered one keeps the neutral value
   * AND counts as "I do not know" (`unknown`), so the block never claims "me · computer · no data" for someone who said nothing (T50b; the profile stays simple on purpose and the factory re-checks it).
   */
  function paramsOfKind(kind, b) {
    b = b || {};
    var base = { audience: 'me', devices: ['computer'], distribution: 'link', data: 'none', offline: 'no', visibility: 'public', has: { mac: false, appleDev: false, googlePlay: false }, budget: '0', native: [], unknown: 0, kind: 'app', experience: 'none', sameUi: false };
    var unknown = 0;
    if (AUDIENCES.indexOf(b.audience) >= 0) base.audience = b.audience; else unknown += 1;
    if (DEVICE_ANSWERS[b.devices]) base.devices = DEVICE_ANSWERS[b.devices].slice(); else if (kind !== 'app') unknown += 1; // a mobile app means phones: that card IS the answer
    if (DATA_ANSWERS.indexOf(b.data) >= 0) base.data = b.data; else unknown += 1;
    base.unknown = unknown;
    if (kind === 'app') return Object.assign(base, { devices: DEVICE_ANSWERS[b.devices] ? DEVICE_ANSWERS[b.devices].slice() : ['iphone', 'android'], distribution: 'store' });
    if (kind === 'tool') return Object.assign(base, { kind: 'tool' });
    return base;
  }

  /** What the app should do and what "it works" means in ONE line for the first task (`firstWin`); a long description is shortened so the end of the sentence survives. */
  function ideaText(b) {
    var d = lineOf(b.description);
    var w = lineOf(b.firstWin);
    if (!d || !w) return d || w;
    var room = TEXT_MAX - Array.from(w).length - 3;
    if (room < 20) return w;
    var chars = Array.from(d);
    return (chars.length > room ? chars.slice(0, room - 1).join('').trim() + '…' : d) + ' — ' + w;
  }

  /**
   * The idea of the person (name, card, description, first success) as the result block of the advisor: the ONE form field that carries it (the installation turns `firstWin` into the first task).
   * With a block pasted from an advisor (`state.advisorResult`, read by the existing parser) its profile and params are kept as long as the card was not changed afterwards; the texts are always the CURRENT fields.
   */
  function advisorBlock(state) {
    var b = state.build;
    var name = appNameFor(state);
    if (!name) return '';
    var r = state.advisorResult;
    var kept = r && r.params && prefillFromAdvisor(r).kind === b.kind;
    var out = { schema: RESULT_SCHEMA, profile: kept ? r.profile : PROFILE_BY_KIND[b.kind] || PROFILE_BY_KIND[RECOMMENDED_KIND], params: kept ? r.params : paramsOfKind(b.kind, b), appName: name };
    var idea = ideaText(b);
    if (idea) out.firstWin = idea;
    // `why` is the advisor's reason for the PROFILE (shown under "why this profile"): only a pasted result brings one, the description of the app never goes there (T50b)
    if (kept && lineOf(r.why)) out.why = lineOf(r.why);
    return BLOCK_MARKER + '\n```json\n' + JSON.stringify(out, null, 2) + '\n```\n';
  }

  /** The issues of the project on GitHub: where the failed installation is explained and where the person asks for help. */
  function repoIssuesUrl(login, name) { return 'https://github.com/' + encodeURIComponent(login || '') + '/' + encodeURIComponent(name || '') + '/issues'; }

  /** Link to the first GitHub screen: create the repository from the template (one click on their side). */
  function createRepoUrl(cfg, login, name) {
    var q = ['template_owner=' + encodeURIComponent(cfg.templateOwner), 'template_name=' + encodeURIComponent(cfg.templateName), 'owner=' + encodeURIComponent(login), 'name=' + encodeURIComponent(name), 'visibility=public'];
    return 'https://github.com/new?' + q.join('&');
  }

  /** Values of a profile of the advisor (a result of the EXISTING parser) -> fields of the build screen. `kind` of the advisor (app|tool|dashboard) -> a card. */
  function prefillFromAdvisor(result) {
    var kind = result.params && result.params.kind;
    return {
      name: result.appName || '',
      kind: kind === 'tool' ? 'tool' : kind === 'dashboard' ? 'web' : (result.profile && /^web/.test(result.profile) ? 'web' : 'app'),
      description: '', // `why` explains the PROFILE (it stays in the pasted result); it is not what the app should do (T50b)
      firstWin: result.firstWin || '',
    };
  }

  /** The message of "Finish with Claude": the template of the language (`{repo}` = owner/repository, `{name}` = repository, `{model}` = CLAUDE_CHAT_MODEL) filled in. '' when the pieces are missing. */
  function claudeMessage(template, owner, repo, when) {
    if (!trim(owner) || repoProblem(repo) || typeof template !== 'string') return '';
    return template.replace(/\{(repo|name|when|model)\}/g, function (m, k) { return k === 'repo' ? trim(owner) + '/' + trim(repo) : k === 'when' ? String(when || '') : k === 'model' ? CLAUDE_CHAT_MODEL : trim(repo); });
  }
  /** T50f: the time zone of the person (`Intl.DateTimeFormat().resolvedOptions().timeZone` of the browser, passed in); anything that is not an IANA-like name = `UTC`. */
  function timezoneOf(name) { return typeof name === 'string' && TIMEZONE_RE.test(name) ? name : 'UTC'; }
  /** T50f: the window the person chose as the value of `ai.window` of the config: `{from, to}` or `'always'` (an unknown choice = the default, daytime). */
  function aiWindowOf(state) { return state.ai.window === 'always' ? 'always' : { from: WINDOW_DAY.from, to: WINDOW_DAY.to }; }
  /** T50f: the "when" part of the message: `dayText` with {from} {to} {tz} filled in, or `alwaysText` for the round-the-clock choice. */
  function claudeWhen(state, dayText, alwaysText) {
    var w = aiWindowOf(state);
    if (w === 'always') return String(alwaysText || '');
    return String(dayText || '').replace(/\{(from|to|tz)\}/g, function (m, k) { return k === 'tz' ? timezoneOf(state.tz) : String(w[k]); });
  }
  /** `https://claude.ai/new?q=<message>`: a plain https base, the message within its limit, encoded exactly with encodeURIComponent. '' when anything is off (no link is rendered then). */
  function claudeLink(base, message) {
    var b = safeUrl(base);
    if (!b || b.indexOf('?') >= 0 || b.indexOf('#') >= 0 || !message || Array.from(message).length > LIMITS.message) return '';
    return safeUrl(b + '?q=' + encodeURIComponent(message), LIMITS.claudeUrl);
  }
  /** T59a: `https://github.com/<owner>/<repo>/<page>` of the provider (chatgpt, copilot); '' for Claude (it has a chat message instead) or when the owner / repository are missing or malformed (no link is rendered then). */
  function providerLink(choice, owner, repo) {
    var page = PROVIDER_PAGES[choice];
    var o = trim(owner);
    if (!page || !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(o) || repoProblem(repo)) return '';
    var target = 'https://github.com/' + o + '/' + trim(repo) + '/' + page;
    return safeUrl(target);
  }
  /** T80f (#751): the first wish of the person = the idea form `teamwain init` wrote into the project; '' without a valid owner / repository. */
  function ideaUrl(owner, repo) {
    var o = trim(owner);
    if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(o) || repoProblem(repo)) return '';
    return 'https://github.com/' + o + '/' + trim(repo) + '/issues/new?template=new-idea.yml';
  }
  /** The steps the page shows and waits for: the progress of the backend without the hidden ones. */
  function visibleSteps(steps) { return (steps || []).filter(function (s) { return HIDDEN_STEPS.indexOf(s && s.id) < 0; }); }

  function initialState(lang) {
    return {
      lang: LANGS.indexOf(lang) >= 0 ? lang : 'en', screen: 'intro', login: null, problem: null,
      project: { name: '', lookup: null, waiting: false, failures: 0, reason: '', expired: false },
      build: { name: '', kind: RECOMMENDED_KIND, description: '', firstWin: '', audience: '', devices: 'both', data: '' }, advisorResult: null, advisorError: null, advisorOk: false,
      ai: { choice: 'claude', window: 'day' }, tz: 'UTC',
      errors: {}, progress: null, itOpen: false, helpOpen: false, kindOpen: false,
    };
  }

  /** The screen of a stored draft: a draft of an older wizard may name the removed `look` step (T85b) - the person goes on to the AI. '' = keep the current one. */
  function draftScreen(screen) {
    var s = screen === 'look' ? 'ai' : screen;
    return SCREENS.indexOf(s) >= 0 && s !== 'building' ? s : '';
  }

  /** The screen a person may enter given the answers so far (no skipping over an unfinished step). */
  function canEnter(state, screen) {
    var i = SCREENS.indexOf(screen);
    if (i <= 1) return true;
    if (!state.login || !projectReady(state.project.lookup)) return false;
    if (i >= 3 && Object.keys(buildProblem(state.build)).length) return false;
    return true;
  }

  return {
    draftScreen: draftScreen, SCREENS: SCREENS, LANGS: LANGS, KINDS: KINDS, RECOMMENDED_KIND: RECOMMENDED_KIND, EXAMPLES: EXAMPLES, exampleFill: exampleFill, AIS: AIS, LIMITS: LIMITS, LOOKUP_FAIL_LIMIT: LOOKUP_FAIL_LIMIT, AUDIENCES: AUDIENCES, DEVICE_ANSWERS: DEVICE_ANSWERS, DATA_ANSWERS: DATA_ANSWERS, FIELD_MAP: FIELD_MAP, EXTRA_FIELDS: EXTRA_FIELDS, ADVISOR_FIELD: ADVISOR_FIELD, SESSIONS: SESSIONS,
    safeUrl: safeUrl, projectReady: projectReady, scopeTooWide: scopeTooWide, installSettingsUrl: installSettingsUrl, checkReason: checkReason, freshCheck: freshCheck, slug: slug, repoProblem: repoProblem, buildProblem: buildProblem, claudeMessage: claudeMessage, CLAUDE_CHAT_MODEL: CLAUDE_CHAT_MODEL, claudeWhen: claudeWhen, aiWindowOf: aiWindowOf, timezoneOf: timezoneOf, WINDOWS: WINDOWS, WINDOW_DAY: WINDOW_DAY, claudeLink: claudeLink, providerLink: providerLink, PROVIDER_PAGES: PROVIDER_PAGES, visibleSteps: visibleSteps, ideaUrl: ideaUrl, ideaText: ideaText, paramsOfKind: paramsOfKind,
    buildAnswers: buildAnswers, advisorBlock: advisorBlock, appNameOf: appNameOf, appNameFor: appNameFor, isAdvisorBlock: isAdvisorBlock, PROFILE_BY_KIND: PROFILE_BY_KIND, createRepoUrl: createRepoUrl, repoIssuesUrl: repoIssuesUrl, prefillFromAdvisor: prefillFromAdvisor, initialState: initialState, canEnter: canEnter,
  };
});

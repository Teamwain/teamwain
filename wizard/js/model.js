// wizard/js/model.js — pure logic of the install wizard (T28c, #467): screens, the map "screen -> field of the install form", validation, the answers sent to the backend.
// No DOM, no network, no storage: the same file runs in the browser (window.WizardModel) and in the tests (CommonJS).
// Every answer of the wizard is a field of the issue form (core/setup/answers.mjs `QUESTIONS`, FORM_KEYS of issue-form.mjs); a test pins the map in both directions.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./langs.js'));
  else root.WizardModel = factory(root.WizardLangs);
})(typeof self !== 'undefined' ? self : this, function (L) {
  'use strict';

  /** T100b (#1118): the three steps: the idea, the project, Claude (`building` = the last step and what comes after it). `ai` = the side way "I use another AI", reached from the last step. */
  var SCREENS = ['build', 'project', 'building'], OTHER_AI = 'ai';
  /** T73f (#844): two screens beside the steps (only with `handover` of config.json): add a file, write a wish. */
  var ADD_SCREENS = ['file', 'wish'];
  var LANGS = L.LANGS, projectLang = L.projectLang;
  var KINDS = ['web', 'app', 'tool'], RECOMMENDED_KIND = 'web';
  var ACCOUNT_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/, OWNER_RE = /^(?=.{1,39}$)[A-Za-z0-9][A-Za-z0-9-]*(?:_[A-Za-z0-9]+)?$/; // a company; whoever has the project (a person whose account the company runs has `_acme` at the end; mirrors core/github/login.mjs, a test)
  var AIS = ['claude', 'chatgpt', 'copilot'];
  /** T50h (#896): when the hourly task works is up to the person: `always` or `<from>-<to>` (`20-6` = over midnight); '' = not chosen yet, nothing is preselected. `day` = 7-22 of a draft of an older wizard. Mirrors core/dispatch/ai-mode.mjs (a test). */
  var WINDOW_HOURS_RE = /^(\d|1\d|2[0-3])-([1-9]|1\d|2[0-4])$/;
  var WINDOW_DAY = { from: 7, to: 22 };
  /** Same shape as the schema of `project.timezone` of the Dispatcher timers: an IANA name such as `Europe/Prague` (it travels in the message, so only safe characters). */
  var TIMEZONE_RE = /^[A-Za-z][A-Za-z0-9_+\/-]{0,63}$/;
  /** T43: this many failed checks of the repository in a row = a visible message with "Try again" (nothing is swallowed silently). */
  var LOOKUP_FAIL_LIMIT = 3;
  /** T50b: `message` = the longest text of the "Finish with Claude" message (it travels in the URL of a new Claude chat); `claudeUrl` = the longest finished link (a message in Czech grows about 3x when encoded). */
  var LIMITS = { detail: 300, name: 40, text: 600, repo: 100, url: 300, message: 2400, claudeUrl: 8300 };
  /** T50b: the optional questions of the build screen (`''` = "not sure yet"); the devices answer is a word, the list comes from DEVICE_ANSWERS. */
  var DATA_ANSWERS = ['none', 'shared'], AUDIENCES = ['me', 'family', 'team', 'public'];
  var DEVICE_ANSWERS = { computer: ['computer'], phone: ['iphone', 'android'], both: ['computer', 'iphone', 'android'] };
  /** The step of the progress the Claude path never fills (the AI is connected from the chat, no secret is stored): it is not shown and not waited for. */
  var HIDDEN_STEPS = ['secret'];

  /** Field of the issue form -> where the wizard gets it: a screen (the person answers) or `default` (a beginner default, never asked). Mirrors FORM_KEYS. */
  var FIELD_MAP = {
    projectLanguage: { screen: 'build' },
    approvers: { default: '' },
    sessions: { screen: 'building' },
    run: { default: 'actions' },
    deploy: { default: 'none' }, // a tool; an app for the web gets `pages` (deployOf)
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
  var APP_NAME_MAX = 40, TEXT_MAX = LIMITS.text;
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

  /** The repository is checked and the app is installed there (`scope` of the lookup; an unknown one does not let the person go on). `all` = the app sees all their repositories: no stop for a person (T125, #1276: a new account has nothing to pick, and our server asks for one project at a time), it is said on the last page; a company has to narrow it down. */
  function projectReady(look) { return !!(look && look.exists && look.appInstalled && (look.scope === 'selected' || (look.scope === 'all' && look.company !== true))); }
  function scopeTooWide(look) { return !!(look && look.appInstalled && look.scope === 'all' && look.company === true); }
  /** Settings of the installation on GitHub (a personal account; the id is a number from the lookup), '' when there is no valid id. */
  function installSettingsUrl(id, company, update) { return Number.isInteger(id) && id > 0 ? 'https://github.com/' + (company ? 'organizations/' + encodeURIComponent(company) + '/' : '') + 'settings/installations/' + id + (update ? '/permissions/update' : '') : ''; } // `update` = right to the page where a new permission is agreed to (T149)
  /** A fixed, harmless reason for the message "I cannot verify your repository (…)": the code of the backend, or the HTTP status, or `network`. Never a value of the request. */
  function checkReason(err) {
    var code = err && typeof err.code === 'string' && /^[A-Za-z0-9._-]{1,40}$/.test(err.code) ? err.code : '';
    if (code) return code;
    return err && Number.isInteger(err.status) && err.status > 0 ? 'HTTP ' + err.status : 'network';
  }
  /** Fresh state of the check of the repository (the name changed, "Try again", the check succeeded). */
  function freshCheck() { return { failures: 0, reason: '', expired: false, refused: '' }; }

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
    var a = { projectLanguage: projectLang(state.lang), sessions: SESSIONS[state.ai.choice] || SESSIONS.claude };
    Object.keys(FIELD_MAP).forEach(function (k) { if (FIELD_MAP[k].default !== undefined && !(k in a)) a[k] = FIELD_MAP[k].default; });
    if (state.ai.choice === 'claude') { a.aiMode = AI_MODE_CHAT_TASK; if (aiWindowOf(state)) a.aiWindow = state.ai.window; } // T50g: the window goes into `ai.window` // T50e: "Finish with Claude" = the hourly chat task (the installation writes `ai.mode` into the config)
    a.deploy = deployOf(state); a.timezone = timezoneOf(state.tz); // T74g (#881): `project.timezone` for EVERY AI: the deploy windows and the summaries run in it, not only the hourly task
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
    var base = { audience: 'me', devices: ['computer'], distribution: 'link', data: 'none', offline: 'no', visibility: 'private', has: { mac: false, appleDev: false, googlePlay: false }, budget: '0', native: [], unknown: 0, kind: 'app', experience: 'none', sameUi: false };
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
  function ideaText(b, max) {
    var d = lineOf(b.description), w = lineOf(b.firstWin);
    var cut = function (text, room) { var c = Array.from(text); return c.length > room ? c.slice(0, room - 1).join('').trim() + '…' : text; };
    var room = (max || TEXT_MAX) - Array.from(w).length - 3;
    if (d && w && room >= 20) return cut(d, room) + ' — ' + w;
    return max ? cut(w || d, max) : w || d; // one of them alone fits already (lineOf)
  }
  /** T92r: the idea of the person; when the project cannot be in their language, it says which one the app itself speaks. */
  function langNote(state) { return projectLang(state.lang) === state.lang ? '' : ' (App language: ' + L.LANG_NAMES[state.lang] + ', ' + state.lang + ')'; }
  function ideaOf(state) {
    var note = langNote(state), idea = ideaText(state.build, note && TEXT_MAX - note.length);
    return idea && idea + note;
  }

  /**
   * The idea of the person (name, card, description, first success) as the result block of the advisor: the ONE form field that carries it (the installation turns `firstWin` into the first task).
   * With a block pasted from an advisor (`state.advisorResult`, read by the existing parser) its profile and params are kept as long as the card was not changed afterwards; the texts are always the CURRENT fields.
   */
  function advisorBlock(state) {
    var b = state.build;
    var name = appNameFor(state); if (!name) return '';
    var r = state.advisorResult, kept = keptAdvice(state);
    var out = { schema: RESULT_SCHEMA, profile: profileOf(state), params: kept ? r.params : paramsOfKind(b.kind, b), appName: name };
    var look = state.project.lookup; // T99b: what the project really is decides, not what was planned
    if (look && look.exists && typeof look.private === 'boolean') out.params = Object.assign({}, out.params, { visibility: look.private ? 'private' : 'public' });
    var idea = ideaOf(state); if (idea && !withFile(state)) out.firstWin = idea; // T73f: with a file the first task waits for it
    // `why` is the advisor's reason for the PROFILE (shown under "why this profile"): only a pasted result brings one, the description of the app never goes there (T50b)
    if (kept && lineOf(r.why)) out.why = lineOf(r.why);
    return BLOCK_MARKER + '\n```json\n' + JSON.stringify(out, null, 2) + '\n```\n' + (sharedLater(state) ? SHARED_LATER + '\n' : '');
  }

  function keptAdvice(state) { var r = state.advisorResult; return !!(r && r.params && prefillFromAdvisor(r).kind === state.build.kind); } function profileOf(state) { return sharedLater(state) ? PROFILE_BY_KIND.web : keptAdvice(state) ? state.advisorResult.profile : PROFILE_BY_KIND[state.build.kind] || PROFILE_BY_KIND[RECOMMENDED_KIND]; }
  var SHARED_LATER = '<!-- teamwain-shared-later v1 true -->'; function wantsShared(state) { var p = keptAdvice(state) ? state.advisorResult.params : paramsOfKind(state.build.kind, state.build); return ['shared', 'company'].indexOf(p.data) >= 0 && ['tool', 'dashboard'].indexOf(p.kind) < 0; } function sharedLater(state) { return state.officeSetup === true && state.handover === true && wantsShared(state); } function sharedSoon(state) { return wantsShared(state) && !sharedLater(state) && profileOf(state) !== 'web-auth'; } // `web-auth` has shared data from the start; T147 (#1329): shared data are switched on at the end, on the last page (office.js), so the app starts without them. Said beside the block, never in it: core/profiles/advisor-result.mjs says why
  /** T85h (#1101): an app for the web goes to GitHub Pages; a tool (and a native app of a pasted advice) has nothing to show there. */
  function deployOf(state) { return /^web-/.test(profileOf(state)) ? 'pages' : 'none'; }
  /** T73f (#844): the person has a file that is not in the project yet (T100c, #1119: `fileSent` = it is), so the AI must not start from one sentence before. Only when handing over is on. */
  function withFile(state) { if (state.fileSent && state.fileSent === state.project.name) return false; return state.handover === true && state.hasFile === true; }

  /** T73f: the idea for the page for a file, in one line (an empty line would end the words of the person there); T89g (#1077): the idea and the note about the language only in the project set up in this tab, a person who came back may have a German app and a French wizard. */
  function noteHere(state) { return ideaHere(state) && langNote(state); } function ideaHere(state) { return state.ideaFor && state.ideaFor === state.project.name ? ideaOf(state) || langNote(state).trim() : ''; }
  /** T73f: is the AI known to be connected? From the fresh check of the project, else from the last progress. Not known = false: then the page promises no start. */
  function aiReady(state) {
    var steps = (state.progress && state.progress.steps) || [];
    return !!(state.project.lookup && state.project.lookup.aiConnected === true) || steps.some(function (s) { return (s.id === 'ai' || s.id === 'secret') && s.state === 'done'; });
  }

  /** The issues of the project on GitHub: where the failed installation is explained and where the person asks for help. */
  function repoIssuesUrl(login, name) { return 'https://github.com/' + encodeURIComponent(login || '') + '/' + encodeURIComponent(name || '') + '/issues'; }

  /** Link to the first GitHub screen: create the repository from the template (one click on their side). */
  function createRepoUrl(cfg, login, name) {
    var q = ['template_owner=' + encodeURIComponent(cfg.templateOwner), 'template_name=' + encodeURIComponent(cfg.templateName), 'owner=' + encodeURIComponent(login), 'name=' + encodeURIComponent(name), 'visibility=private'];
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
  /** A stored choice as the value of `ai.window` of the config: `{from, to}` or `'always'`; null = not chosen, half chosen or not valid (never a guessed window). */
  function windowOf(value) {
    if (value === 'always') return 'always';
    if (value === 'day') return { from: WINDOW_DAY.from, to: WINDOW_DAY.to };
    var m = WINDOW_HOURS_RE.exec(String(value || ''));
    return m && m[1] !== m[2] ? { from: Number(m[1]), to: Number(m[2]) } : null;
  }
  /** The choice of this page. Own hours count only with `hours: true` of config.json: the released template (v0.4.0) knows just WINDOWS_NAMED and its installation stops on anything else. Switch it on after 0.5.0 is released and teamwain-start uses it. */
  var WINDOWS_NAMED = ['day', 'always'];
  function aiWindowOf(state) { return state.hours === true || WINDOWS_NAMED.indexOf(state.ai.window) >= 0 ? windowOf(state.ai.window) : null; }
  /** The two fields "from" and "to" as texts ('' = not picked). */
  function windowFields(value) {
    var w = windowOf(value);
    var p = w && w !== 'always' ? [w.from, w.to] : value === 'always' ? [] : String(value || '').split('-');
    return { from: String(p[0] == null ? '' : p[0]), to: String(p[1] == null ? '' : p[1]) };
  }
  /** One control was used: an hour of `from` | `to` (the choice may stay half made: `8-`), or `always` switched on / off. Hours replace "any time" and the other way round. */
  function setWindow(state, field, value) {
    if (field === 'named') { if (WINDOWS_NAMED.indexOf(value) >= 0) state.ai.window = value; return true; }
    var f = windowFields(state.ai.window);
    if (field === 'always') { if (value || state.ai.window === 'always') state.ai.window = value ? 'always' : ''; return true; }
    f[field] = /^\d{1,2}$/.test(value) ? value : '';
    state.ai.window = f.from || f.to ? f.from + '-' + f.to : '';
    return true;
  }
  /** T50f: the "when" part of the message: `dayText` (T50h: `nightText` when the hours go over midnight) with {from} {to} {tz} filled in, or `alwaysText` for the round-the-clock choice; '' while nothing is chosen. */
  function claudeWhen(state, dayText, nightText, alwaysText) {
    var w = aiWindowOf(state);
    if (!w) return '';
    if (w === 'always') return String(alwaysText || '');
    return String((w.from > w.to ? nightText : dayText) || '').replace(/\{(from|to|tz)\}/g, function (m, k) { return k === 'tz' ? timezoneOf(state.tz) : String(w[k]); });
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
    if (!page || !OWNER_RE.test(o) || repoProblem(repo)) return '';
    var target = 'https://github.com/' + o + '/' + trim(repo) + '/' + page; return safeUrl(target);
  }
  /** T80f (#751): the first wish of the person = the idea form `teamwain init` wrote into the project; '' without a valid owner / repository. */
  function ideaUrl(owner, repo) {
    var o = trim(owner);
    if (!OWNER_RE.test(o) || repoProblem(repo)) return '';
    return 'https://github.com/' + o + '/' + trim(repo) + '/issues/new?template=new-idea.yml';
  }
  /** T88d (#823): the rule the person imports on GitHub to lock the main branch (mirror of templates/setup/main-lock.json; a test compares them). It names no project and has no exception for anyone. */
  var LOCK_RULE = {
    name: 'main - PR only + PR tests', target: 'branch', enforcement: 'active', conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } }, bypass_actors: [],
    rules: [
      { type: 'deletion' }, { type: 'non_fast_forward' },
      { type: 'pull_request', parameters: { required_approving_review_count: 0, dismiss_stale_reviews_on_push: false, require_code_owner_review: false, require_last_push_approval: false, required_review_thread_resolution: false } },
      { type: 'required_status_checks', parameters: { strict_required_status_checks_policy: false, do_not_enforce_on_create: false, required_status_checks: [{ context: 'pr-tests / PR testy', integration_id: 15368 }] } },
    ],
  };
  var LOCK_FILE = 'main-lock.json';
  function lockFileHref() { return 'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(LOCK_RULE, null, 2) + '\n'); }
  /** The rules page of the project; '' for an invalid owner or name. */
  function lockUrl(owner, repo) {
    var o = trim(owner);
    return !OWNER_RE.test(o) || repoProblem(repo) ? '' : 'https://github.com/' + o + '/' + trim(repo) + '/settings/rules';
  }
  /** The steps the page shows and waits for: the progress of the backend without the hidden ones. */
  function visibleSteps(steps) { return (steps || []).filter(function (s) { return HIDDEN_STEPS.indexOf(s && s.id) < 0; }); }

  function initialState(lang) {
    return {
      lang: LANGS.indexOf(lang) >= 0 ? lang : 'en', screen: 'build', login: null, uid: 0, problem: null, solo: false, companies: false, trial: null, company: '',
      project: { name: '', suggested: '', checking: false, made: '', born: '', ask: 0, askBy: '', making: false, byHand: false, started: '', startedAi: '', startedBy: '', startedUid: 0, unstarted: '', startSent: '', startSentAt: 0, startWindow: '', finished: '', lookup: null, waiting: false, failures: 0, reason: '', expired: false, refused: '' }, claudeOpened: '',
      build: { name: '', kind: RECOMMENDED_KIND, description: '', firstWin: '', audience: '', devices: 'both', data: '' }, advisorResult: null, advisorError: null, advisorOk: false,
      ai: { choice: 'claude', window: 'always' }, tz: 'UTC',
      handover: false, hours: false, hasFile: false, fileSent: '', returning: false, picking: false, choosing: false, cameBack: '', mine: null, sessionOver: false, hourOver: false, addView: '', ideaFor: '',
      known: false, unseen: 0, errors: {}, progress: null, gate: '', gateLogin: '', itOpen: false, helpOpen: false, refineOpen: false, fileLook: false, offline: false, accountOpen: false,
    };
  }

  /** The screen of a stored draft. Without an idea it is the first step (an older wizard asked for the project first); `look` and `ai` of an older wizard open the second step, which goes on by itself once the project is checked (draft.js). */
  function draftScreen(screen, state) {
    if (ADD_SCREENS.indexOf(screen) >= 0) return state.handover === true ? screen : 'build';
    if (Object.keys(buildProblem(state.build)).length) return state.returning === true && (screen === 'project' || screen === OTHER_AI) ? 'project' : 'build'; // T73f: who came back needs no idea
    if (screen === 'building' || (screen === OTHER_AI && isStarted(state))) return isStarted(state) ? screen : 'project';
    return ['project', 'look', OTHER_AI].indexOf(screen) >= 0 ? 'project' : 'build';
  }
  /** T101c (#1141): the account of a company the project goes to, '' = the one of the person (also while `companies` of config.json is off, or when they wrote their own). ownerOf = whose address on GitHub it has, refOf = what our server is asked about. */
  function companyOf(state) { return state.companies === true && state.solo !== true && ACCOUNT_RE.test(state.company || '') && state.company.toLowerCase() !== String(state.login).toLowerCase() ? state.company : ''; } function ownerOf(state) { return companyOf(state) || state.login; } function refOf(state, name) { return companyOf(state) ? companyOf(state) + '/' + name : name; }
  /** isStarted: the installation of THIS project was asked for (or is already over). mayMake (T101a, #1138): may a project be made or set up on the account of this person? Only once they said they are here for themselves; one that is set up already, or whose installation runs, goes on, but only while it exists: a new one is not made in its place. */
  function isStarted(state) { var p = state.project; return !!p.name && (p.started === p.name || p.finished === p.name); } function mayMake(state) { var look = state.project.lookup || {}; return state.solo === true || !!companyOf(state) || look.installed === true || (isStarted(state) && look.exists !== false); }

  /** The screen a person may enter given the answers so far (no skipping over an unfinished step). */
  function canEnter(state, screen) {
    if (ADD_SCREENS.indexOf(screen) >= 0) return state.handover === true && !repoProblem(state.project.name); // the screen itself asks for the sign-in
    var idea = !Object.keys(buildProblem(state.build)).length; if (screen === 'build') return true;
    return screen === 'project' ? idea || state.returning === true : !!state.login && mayMake(state) && (isStarted(state) || ((idea || state.project.lookup && state.project.lookup.installed === true) && projectReady(state.project.lookup)));
  }
  var PRICE_URLS = { claude: 'https://claude.com/pricing', github: 'https://github.com/pricing' }; // said before anything is made (#155, #157 of the outside check); no number here, it would grow old
  return {
    PRICE_URLS: PRICE_URLS, withFile: withFile, sharedLater: sharedLater, sharedSoon: sharedSoon, wantsShared: wantsShared, SHARED_LATER: SHARED_LATER, ideaHere: ideaHere, noteHere: noteHere, aiReady: aiReady, ADD_SCREENS: ADD_SCREENS, draftScreen: draftScreen, SCREENS: SCREENS, OTHER_AI: OTHER_AI, isStarted: isStarted, ACCOUNT_RE: ACCOUNT_RE, companyOf: companyOf, ownerOf: ownerOf, refOf: refOf, LANGS: LANGS, KINDS: KINDS, RECOMMENDED_KIND: RECOMMENDED_KIND, EXAMPLES: EXAMPLES, exampleFill: exampleFill, AIS: AIS, LIMITS: LIMITS, LOOKUP_FAIL_LIMIT: LOOKUP_FAIL_LIMIT, AUDIENCES: AUDIENCES, DEVICE_ANSWERS: DEVICE_ANSWERS, DATA_ANSWERS: DATA_ANSWERS, FIELD_MAP: FIELD_MAP, EXTRA_FIELDS: EXTRA_FIELDS, ADVISOR_FIELD: ADVISOR_FIELD, SESSIONS: SESSIONS,
    safeUrl: safeUrl, projectReady: projectReady, scopeTooWide: scopeTooWide, installSettingsUrl: installSettingsUrl, checkReason: checkReason, freshCheck: freshCheck, slug: slug, repoProblem: repoProblem, buildProblem: buildProblem, claudeMessage: claudeMessage, CLAUDE_CHAT_MODEL: CLAUDE_CHAT_MODEL, claudeWhen: claudeWhen, aiWindowOf: aiWindowOf, WINDOWS_NAMED: WINDOWS_NAMED, timezoneOf: timezoneOf, windowOf: windowOf, windowFields: windowFields, setWindow: setWindow, WINDOW_HOURS_RE: WINDOW_HOURS_RE, WINDOW_DAY: WINDOW_DAY, claudeLink: claudeLink, providerLink: providerLink, PROVIDER_PAGES: PROVIDER_PAGES, visibleSteps: visibleSteps, LOCK_RULE: LOCK_RULE, LOCK_FILE: LOCK_FILE, lockFileHref: lockFileHref, lockUrl: lockUrl, ideaUrl: ideaUrl, ideaText: ideaText, paramsOfKind: paramsOfKind,
    buildAnswers: buildAnswers, deployOf: deployOf, advisorBlock: advisorBlock, appNameOf: appNameOf, appNameFor: appNameFor, isAdvisorBlock: isAdvisorBlock, PROFILE_BY_KIND: PROFILE_BY_KIND, createRepoUrl: createRepoUrl, repoIssuesUrl: repoIssuesUrl, prefillFromAdvisor: prefillFromAdvisor, initialState: initialState, canEnter: canEnter, mayMake: mayMake,
  };
});

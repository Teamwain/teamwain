// wizard/js/build.js — the screen "What you build" (T85a, #772): one question with one text field, the rest is a click.
// Pure functions and HTML strings (no DOM, no network, no storage); the same file runs in the browser (window.WizardBuild) and in the tests (CommonJS). Texts: locales/<lang>/wizard.json (`build.*`).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./model.js'), require('./first-file.js'), require('./ideas.js'));
  else root.WizardBuild = factory(root.WizardModel, root.WizardFirstFile, root.WizardIdeas);
})(typeof self !== 'undefined' ? self : this, function (M, FF, ID) {
  'use strict';

  /** The text field accepts a whole pasted advisor block (read by the parser); a description of a person is checked against LIMITS.text. */
  var PASTE_MAX = 20000;
  /** The character count is shown only from this length. */
  var COUNT_FROM = 500;
  /** Version of the draft: an older one carries a typed app name and a typed first success, which the screen no longer asks for. */
  var DRAFT_VERSION = 2;

  function str(v) { return String(v == null ? '' : v); }

  /** A click on an example: a new idea, so a pasted advisor result (its name and profile) is dropped. false for an unknown id or a missing text. */
  function applyExample(state, id, tr) {
    var fill = M.exampleFill(id, tr);
    if (!fill || !fill.description) return false;
    Object.assign(state.build, fill, { name: '' });
    state.advisorResult = null; state.advisorError = null; state.advisorOk = false; state.advisorNeedsText = false; state.errors = {};
    return true;
  }

  /** The whole old text was replaced by one input (select all and type or paste): hardly anything of its start and end is left. */
  function replacedWhole(old, value) {
    var max = Math.min(old.length, value.length), start = 0, end = 0;
    while (start < max && old[start] === value[start]) start += 1;
    while (end < max - start && old[old.length - 1 - end] === value[value.length - 1 - end]) end += 1;
    return old.length > 0 && start + end < Math.min(3, old.length);
  }

  /** The person typed: the first success of an example holds only while the description is exactly the text of the example; a deleted description takes the pasted result and its name with it. */
  function setDescription(state, value) {
    var old = state.build.description;
    if (value === old) return;
    var block = M.isAdvisorBlock(value);
    if (block && !M.isAdvisorBlock(old)) state.beforePaste = old;
    if (!block && (!value.trim() || replacedWhole(old, value))) { state.advisorResult = null; state.build.name = ''; state.beforePaste = ''; }
    state.build.description = value;
    state.build.firstWin = '';
    state.advisorOk = false; state.advisorError = null; state.advisorNeedsText = false;
  }

  /** A click on another answer or card: what the screen shows is what gets sent, so the profile and params of a pasted result are dropped (the description and the name stay). */
  function setAnswer(state, name, value) {
    if (state.build[name] === value) return;
    state.build[name] = value;
    state.advisorResult = null; state.advisorOk = false;
  }

  function devicesOf(list) {
    var mobile = (list || []).some(function (d) { return d !== 'computer'; });
    var computer = (list || []).indexOf('computer') >= 0;
    return mobile && computer ? 'both' : computer ? 'computer' : 'phone';
  }

  /** The answer of the parser for a pasted block: its first success becomes the description (without one the text the person had stays; with neither the person is asked for a sentence), its params pre-select the buttons. */
  function applyAdvisor(state, r) {
    if (!r.ok) { state.advisorError = r.error; state.advisorResult = null; state.advisorOk = false; state.advisorNeedsText = false; return; }
    var p = r.result.params || {};
    var description = r.prefill.firstWin || str(state.beforePaste);
    state.build = {
      name: r.prefill.name, kind: r.prefill.kind, description: description, firstWin: '',
      audience: M.AUDIENCES.indexOf(p.audience) >= 0 ? p.audience : '',
      devices: devicesOf(p.devices),
      data: M.DATA_ANSWERS.indexOf(p.data) >= 0 ? p.data : '',
    };
    state.advisorResult = r.result; state.advisorError = null; state.advisorOk = !!description; state.advisorNeedsText = !description; state.errors = {};
  }

  /** What goes into the draft of this tab: never a pasted block. */
  function toDraft(build) {
    return Object.assign({ v: DRAFT_VERSION }, build, M.isAdvisorBlock(build.description) ? { description: '' } : null);
  }

  /** A draft of this or an older version of the page -> the fields of the screen (unknown values fall back to the defaults). */
  function fromDraft(d) {
    var current = d.v === DRAFT_VERSION;
    var description = str(d.description);
    return {
      name: current ? str(d.name) : '',
      kind: M.KINDS.indexOf(d.kind) >= 0 ? d.kind : M.RECOMMENDED_KIND,
      description: description || str(d.firstWin),
      firstWin: current && description ? str(d.firstWin) : '',
      audience: M.AUDIENCES.indexOf(d.audience) >= 0 ? d.audience : '',
      devices: Object.prototype.hasOwnProperty.call(M.DEVICE_ANSWERS, d.devices) ? d.devices : 'both',
      data: M.DATA_ANSWERS.indexOf(d.data) >= 0 ? d.data : '',
    };
  }

  function countOf(text) { return str(text).trim().length; }

  /** The sentence under the field goes away as soon as the text is fine again, not only after the next press of the button: the page is not painted while a person writes. */
  function clearError(state, root) {
    var code = state.errors && state.errors.description, field = root.querySelector('#f-description'), note = root.querySelector('#err-description');
    if (!code || (M.buildProblem(state.build) || {}).description) return;
    delete state.errors.description;
    if (note) note.remove();
    if (field) { field.removeAttribute('aria-invalid'); field.setAttribute('aria-describedby', 'hint-description'); }
  }

  /** The person types: the state, the count under the field and the sentence of an error, without painting the page. `text` = the words by their key. */
  function typed(state, root, value, text) {
    setDescription(state, value);
    var count = root.querySelector('#description-count'), n = countOf(value);
    if (count) { count.hidden = n < COUNT_FROM; count.textContent = text('build.count').replace('{n}', n).replace('{max}', M.LIMITS.text); }
    clearError(state, root);
  }

  /** The screen. `h` = the helpers of render.js: { esc, link, nav, problem }. */
  function render(state, tr, cfg, h) {
    var esc = h.esc;
    var b = state.build;
    var code = state.errors && state.errors.description;
    var errKey = code === 'empty' ? 'build.empty' : code === 'long' ? 'err.field.long' : code ? 'err.field.shape' : '';
    var ids = ['hint-description'].concat(errKey ? ['err-description'] : []);
    var n = countOf(b.description);

    var field = '<div class="field"><h2><label for="f-description">' + esc(tr('make.title')) + '</label></h2><p class="hint" id="hint-description">' + esc(tr('build.hint')) + '</p>'
      + '<textarea id="f-description" data-field="description" rows="3" maxlength="' + PASTE_MAX + '" placeholder="' + esc(tr('build.placeholder')) + '"' + (errKey ? ' aria-invalid="true"' : '') + ' aria-describedby="' + ids.join(' ') + '">' + esc(b.description) + '</textarea>'
      + '<p class="hint count-chars" id="description-count"' + (n >= COUNT_FROM ? '' : ' hidden') + '>' + esc(tr('build.count', { n: n, max: M.LIMITS.text })) + '</p>'
      + (errKey ? '<p class="err" id="err-description" role="alert">' + esc(tr(errKey)) + '</p>' : '')
      + (state.advisorError ? '<p class="err" role="alert">' + esc(tr('build.paste.err', { code: state.advisorError.code, path: state.advisorError.path ? ' ' + state.advisorError.path : '' })) + '</p>' : '')
      + (state.advisorOk ? '<p class="ok" role="status">' + esc(tr('build.paste.ok')) + '</p>' : '')
      + (state.advisorNeedsText ? '<p class="hint" role="status">' + esc(tr('build.paste.needText')) + '</p>' : '') + '</div>';

    var examples = '<p class="or">' + esc(tr('build.examples.title')) + '</p><div class="chips">'
      + M.EXAMPLES.map(function (id) { return '<button type="button" class="card example" data-action="use-example" data-example="' + id + '">' + esc(tr('build.example.' + id + '.title')) + '</button>'; }).join('') + '</div>';

    var links = ID.links(cfg, ID.message(state, tr));
    var help = '<details class="help" id="build-help"' + (state.helpOpen ? ' open' : '') + '><summary class="link">' + esc(tr('build.help')) + '</summary><section class="card">' + ID.field(state, tr, esc) + '<p>' + esc(tr('build.advisor.text')) + '</p><div class="row">'
      + h.link(links.claude, 'btn', tr('build.advisor.claude'), ' id="advise-claude"', false, M.LIMITS.claudeUrl) + h.link(links.chatgpt, 'btn', tr('build.advisor.chatgpt'), ' id="advise-chatgpt"', false, M.LIMITS.claudeUrl)
      + '<button type="button" class="btn" data-action="copy-advisor">' + esc(tr('build.advisor.copy')) + '</button></div>'
      + (state.briefNote ? '<p class="hint" role="status">' + esc(tr(state.briefNote)) + '</p>' : '')
      + (state.briefNote === 'build.advisor.copyFail' ? '<label for="advisor-message">' + esc(tr('build.advisor.messageLabel')) + '</label><textarea id="advisor-message" class="notoken-text" readonly rows="6">' + esc(ID.message(state, tr)) + '</textarea>' : '')
      + '</section>' + examples + '</details>';

    // 0.14.0: one question, the files and one button. What has a good answer already (who, what kind, when) stands in Settings; "I already have a project" is the tab "My apps"
    return h.problem(state, tr) + field + FF.step(state, { esc: esc, tr: tr }) + FF.warning(state, { esc: esc, tr: tr })
      + '<div class="nav"><button type="button" class="btn main wide" data-action="next">' + esc(tr('make.button')) + '</button></div>' + (b.description.trim() && !state.helpOpen ? '' : '<div class="asides">' + help + '</div>');
  }

  /** What the app is, for the page Settings: every question has an answer from the start (T100b, #1118: a web app, for a computer and a phone). */
  function refine(state, tr, esc) {
    var b = state.build, kinds = M.KINDS.map(function (k) {
      var on = b.kind === k;
      return '<label class="card choice' + (on ? ' on' : '') + '"><input type="radio" id="f-kind-' + k + '" name="kind" data-field="kind" value="' + k + '"' + (on ? ' checked' : '') + '><span class="ct">' + esc(tr('build.kind.' + k + '.title')) + (k === M.RECOMMENDED_KIND ? ' <em class="tag">' + esc(tr('build.kind.recommended')) + '</em>' : '') + '</span><span class="cx">' + esc(tr('build.kind.' + k + '.text')) + '</span></label>';
    }).join('');
    return (b.kind === M.RECOMMENDED_KIND ? '<p>' + esc(tr('build.webapp')) + '</p>' : '') + '<fieldset class="field"><legend>' + esc(tr('build.kind.label')) + '</legend><div class="cards">' + kinds + '</div></fieldset>'
      + radios(state, tr, esc, 'audience', M.AUDIENCES.filter(function (v) { return v !== 'family' || b.audience === v; })) // `family` = an answer of an older draft or of the advisor
      + radios(state, tr, esc, 'devices', Object.keys(M.DEVICE_ANSWERS)) + radios(state, tr, esc, 'data', M.DATA_ANSWERS.slice().reverse().concat(['']))
      + (M.sharedLater && M.sharedLater(state) ? '<p class="hint" id="data-later" role="note">' + esc(tr('build.data.later')) + '</p>' : M.sharedSoon && M.sharedSoon(state) ? '<p class="hint" id="data-soon" role="note">' + esc(tr('build.data.soon')) + '</p>' : '');
  }

  /** T50h (#896), in the first step since T100c (#1119): the installation starts by itself in the second one and writes the hours into the project; the message for Claude says the same ones. When Teamwain works. Any time unless the person says otherwise: two fields "from" / "to" in whole hours, or the two choices the released template knows (model.js, aiWindowOf). */
  function hours(state, tr, esc) {
    var w = state.ai.window, need = state.errors && state.errors.window && !M.aiWindowOf(state) ? '<p class="err" role="alert">' + esc(tr('ai.window.need')) + '</p>' : '', title = '<h3 id="window-title">' + esc(tr('ai.window.title')) + '</h3>', tz = { tz: M.timezoneOf(state.tz) };
    if (state.hours !== true) {
      var named = M.WINDOWS_NAMED.map(function (k) {
        var on = w === k;
        return '<label class="card choice' + (on ? ' on' : '') + '"><input type="radio" name="aiWindow" data-field="aiWindow" value="' + k + '"' + (on ? ' checked' : '') + '><span class="ct">' + esc(k === 'day' ? tr('ai.window.day') : tr('ai.window.always')) + '</span></label>';
      }).join('');
      return title + need + '<div class="cards two" role="group" aria-labelledby="window-title">' + named + '</div><p class="hint">' + esc(tr('ai.window.zone', tz)) + '</p>';
    }
    var f = M.windowFields(w), same = f.from !== '' && f.from === f.to;
    var pick = function (name, id, key, first, value) {
      var opts = '<option value="">' + esc(tr('ai.window.pick')) + '</option>';
      for (var h = first; h < first + 24; h++) opts += '<option value="' + h + '"' + (String(h) === value ? ' selected' : '') + '>' + h + ':00</option>';
      return '<div><label for="' + id + '">' + esc(tr(key)) + '</label><select id="' + id + '" data-field="' + name + '" aria-describedby="window-hint' + (same ? ' window-same' : '') + '"' + (same ? ' aria-invalid="true"' : '') + '>' + opts + '</select></div>';
    };
    return title + need + '<div role="group" aria-labelledby="window-title"><div class="cards two">'
      + pick('windowFrom', 'f-window-from', 'ai.window.from', 0, f.from) + pick('windowTo', 'f-window-to', 'ai.window.to', 1, f.to) + '</div>'
      + (same ? '<p class="err" id="window-same" role="alert">' + esc(tr('ai.window.same')) + '</p>' : '')
      + '<div class="cards"><label class="card choice' + (w === 'always' ? ' on' : '') + '"><input type="checkbox" id="f-window-always" data-field="windowAlways"' + (w === 'always' ? ' checked' : '') + '><span class="ct">' + esc(tr('ai.window.always')) + '</span></label></div>'
      + '<p class="hint" id="window-hint">' + esc(tr('ai.window.hint', tz)) + '</p></div>';
  }

  /** One question as buttons (real radio inputs: arrows and Space work). The option texts are `build.<name>.<value>`, '' = "unsure". */
  function radios(state, tr, esc, name, values) {
    var picked = str(state.build[name]);
    return '<fieldset class="field"><legend>' + esc(tr('build.' + name + '.label')) + '</legend><div class="chips">' + values.map(function (v) {
      var on = picked === v;
      return '<label class="card choice' + (on ? ' on' : '') + '"><input type="radio" id="f-' + name + '-' + (v || 'unsure') + '" name="' + name + '" data-field="' + name + '" value="' + v + '"' + (on ? ' checked' : '') + '><span>' + esc(tr('build.' + name + '.' + (v || 'unsure'))) + '</span></label>';
    }).join('') + '</div></fieldset>';
  }

  return { render: render, refine: refine, hours: hours, applyExample: applyExample, setDescription: setDescription, setAnswer: setAnswer, applyAdvisor: applyAdvisor, toDraft: toDraft, fromDraft: fromDraft, clearError: clearError, typed: typed, countOf: countOf, PASTE_MAX: PASTE_MAX, COUNT_FROM: COUNT_FROM };
});

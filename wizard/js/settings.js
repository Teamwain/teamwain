// wizard/js/settings.js — "Settings" (0.14.0): everything that has a good answer already stands here, filled in, so nobody has to come. The first part is for everybody, the rest for whoever looks after the company.
// Each line says honestly how far it is: `works`, `tech` = somebody from IT sets it up by our guide, `soon` = not built yet, `desk` = it is on the board of the company. This page switches on nothing in a project: our app may not write its files.
// Pure functions and HTML strings, every value escaped; the same file runs in the browser (window.WizardSettings) and in the tests (CommonJS). Texts: `set.*` of locales/<lang>/wizard.json.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./model.js'), require('./build.js'), require('./langs.js'), require('./connections.js'), require('./notoken.js'));
  else root.WizardSettings = factory(root.WizardModel, root.WizardBuild, root.WizardLangs, root.WizardConnections, root.WizardNoToken);
})(typeof self !== 'undefined' ? self : this, function (M, B, L, CN, NT) {
  'use strict';

  var DOCS = 'https://github.com/teamwain/teamwain/blob/main/docs/', MANY = ['obchody.md']; // written in more languages
  var SECTIONS = ['basic', 'ai', 'server', 'firm', 'data', 'safety', 'extras'];
  /** The lines without a control of their own: [id, state, guide]. */
  var LINES = {
    server: [['tests', 'works'], ['own', 'tech', 'servery.md'], ['minutes', ''], ['messages', 'tech', 'adaptery.md'], ['updates', 'works']],
    firm: [['people', 'desk'], ['owners', 'desk'], ['usage', 'desk'], ['backups', 'desk'], ['papers', 'desk']],
    data: [['google', 'desk'], ['microsoft', 'desk'], ['apps', 'desk'], ['ideas', 'desk']],
    safety: [['yes', 'works'], ['rights', ''], ['sites', 'desk'], ['lock', 'tech', 'tym.md']],
    extras: [['second', 'soon'], ['queue', 'soon'], ['plan', 'soon'], ['stores', 'tech', 'obchody.md'], ['hosts', 'soon']],
  };

  function at(state) { return SECTIONS.indexOf(state.setAt) >= 0 ? state.setAt : ''; }

  /** `h` = the helpers of render.js: esc, link. */
  function render(state, tr, cfg, h) {
    var esc = h.esc, now = at(state), open = now || SECTIONS[0], t = function (k, v) { return esc(tr(k, v)); };
    var badge = function (s) { return s ? '<span class="state ' + s + '">' + t('set.state.' + s) + '</span>' : ''; };
    var button = function (action, key) { return '<button type="button" class="btn" data-action="' + action + '">' + t(key) + '</button>'; };
    var line = function (title, text, state2, control) { return '<li><div><h3>' + title + '</h3><p>' + text + '</p></div>' + badge(state2) + (control || '') + '</li>'; };
    var list = function (rows) { return '<ul class="set-lines">' + rows.join('') + '</ul>'; };
    var guide = function (file) { if (!file) return ''; var czech = state.lang !== 'cs' && MANY.indexOf(file) < 0; return h.link(DOCS + file, 'btn', tr('set.guide') + (czech ? ' (CS)' : ''), czech ? ' hreflang="cs"' : ''); }; // the guides are in Czech so far, and the button says so

    /** The board of a company exists only where the projects of companies do: anywhere else its lines are "not yet". */
    var plain = function (section) {
      return list(LINES[section].map(function (r) {
        var id = section + '.' + r[0], s = r[1] === 'desk' && state.officeSetup !== true ? 'soon' : r[1], control = guide(r[2]);
        if (id === 'server.minutes') control = CN.visible(state) ? button('set-links', 'set.show') : h.link(CN.billingUrl(state), 'btn', tr('set.show'));
        if (id === 'safety.rights') control = cfg.siteUrl ? h.link(String(cfg.siteUrl).replace(/\/+$/, '') + '/security', 'btn', tr('set.show'), ' hreflang="en"') : '';
        return line(t('set.' + id), t('set.' + id + '.text'), s, control);
      }));
    };

    var whose = function () {
      if (state.companies !== true) return '';
      var d = state.defaults || {}, place = d.place || '', bad = place === 'company' && !!d.company && (!M.ACCOUNT_RE.test(d.company) || d.company.toLowerCase() === String(state.login || '').toLowerCase());
      var one = function (v) { var on = place === v; return '<label class="card choice' + (on ? ' on' : '') + '"><input type="radio" name="place" data-field="place" value="' + v + '"' + (on ? ' checked' : '') + '><span>' + t('set.whose.' + v) + '</span></label>'; };
      return '<fieldset class="field"><legend>' + t('set.whose') + '</legend><div class="chips">' + one('company') + one('me') + '</div></fieldset>'
        + (place === 'company' ? '<div class="field"><label for="f-place">' + t('owner.account.label') + '</label><input id="f-place" data-field="placeCompany" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" value="' + esc(d.company || '') + '"' + (bad ? ' aria-invalid="true"' : '') + ' aria-describedby="hint-place"><p class="hint after" id="hint-place">' + t('owner.account.hint') + '</p>' + (bad ? '<p class="err" role="alert">' + t('owner.account.rule') + '</p>' : '') + '</div>' : '');
    };
    var basic = function () {
      return list([line('GitHub', t('project.signedIn', { login: state.login }) + '<br>' + t('set.signout.note'), '', button('other-account', 'set.change') + ' ' + button('sign-out', 'set.signout'))]) + whose()
        + '<details class="help" id="set-kind"' + (state.kindOpen ? ' open' : '') + '><summary class="link">' + t('set.kind') + '</summary>' + B.refine(state, tr, esc) + '</details>'
        + '<details class="help" id="set-hours"' + (state.hoursOpen ? ' open' : '') + '><summary class="link">' + t('set.hours') + '</summary>' + B.hours(state, tr, esc) + '</details>'
        + '<div class="field"><label for="f-lang">' + t('set.lang') + '</label><select id="f-lang" data-field="lang"' + (state.langLocked ? ' disabled aria-describedby="lang-why"' : '') + '>' + L.options(state.lang) + '</select>' + (state.langLocked ? '<p class="hint" id="lang-why">' + t('build.file.unticked') + '</p>' : '') + '</div><button type="button" class="btn quiet look" data-look-switch aria-pressed="false">' + t('look.dark') + '</button>';
    };
    var ai = function () {
      var soon = cfg.aiSoon || NT.SOON_CHOICES;
      return list(NT.AI_CARDS.map(function (k) {
        var used = state.ai.choice === k, s = soon.indexOf(k) >= 0 ? 'soon' : used ? 'used' : 'tech';
        return line(t('ai.' + k + '.title'), t('set.ai.plan'), s, s === 'tech' || (k === 'claude' && !used) ? '<button type="button" class="btn" data-action="set-ai" data-ai="' + k + '">' + t('set.use') + '</button>' : '');
      }).concat([line(t('set.ai.own'), t('set.ai.own.text'), 'tech', guide('adaptery.md')), line(t('set.ai.inside'), t('set.ai.inside.text'), state.officeSetup === true ? 'desk' : 'soon')]));
    };
    var body = { basic: basic, ai: ai }[open] || function () { return plain(open); };
    var menu = SECTIONS.map(function (s) { return '<button type="button" class="set-go" data-action="set-open" data-set="' + s + '" id="set-' + s + '"' + (s === open ? ' aria-current="true"' : '') + '><b>' + t('set.' + s) + '</b><span class="hint">' + t('set.' + s + '.lead') + '</span></button>'; }).join('');
    return '<div class="settings' + (now ? ' inside' : '') + '"><nav class="set-menu" aria-label="' + t('tab.settings') + '"><h2>' + t('tab.settings') + '</h2><p class="lead">' + t('set.lead') + '</p>' + menu + '</nav>'
      + '<section class="set-body"><button type="button" class="btn quiet link-like set-back" data-action="set-open" data-set="">‹ ' + t('tab.settings') + '</button><h2>' + t('set.' + open) + '</h2><p class="lead">' + t((open === 'firm' || open === 'data') && state.officeSetup === true ? 'set.desk.where' : 'set.' + open + '.lead') + '</p>' + body() + '</section></div>';
  }

  return { SECTIONS: SECTIONS, LINES: LINES, DOCS: DOCS, at: at, render: render };
});

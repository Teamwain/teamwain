// wizard/js/ideas.js — "Not sure what to build?" (T110, #1241): the person may write the website of the company and their own AI suggests three apps for it. A help, never a catalogue (#786).
// The address goes nowhere but into the message for the AI: it is not sent to us, not kept in the draft and gone with the page. Pure functions and one touch of the page (`refresh`); no network, no storage.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./model.js'));
  else root.WizardIdeas = factory(root.WizardModel);
})(typeof self !== 'undefined' ? self : this, function (M) {
  'use strict';

  /** Longer than any address of a home page; a pasted text is not an address. The finished address has the same limit: one letter outside of a-z is up to nine signs in it, and a longer link would be no link. */
  var WEB_MAX = 200;
  /** Letters, digits and hyphens, at least one dot, a last part that is not a number: no `localhost`, no address of a machine. */
  var HOST_RE = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:[a-z]{2,}|xn--[a-z0-9-]+)$/;
  /** Names that lead inside a company; the AI could not read them and nobody else should learn them. */
  var INSIDE_RE = /\.(?:local|internal|intranet|lan|home|corp|localhost|test|invalid|home\.arpa)$/;

  /** What the person typed -> `https://host/path` for the message (`http` only when they wrote it); '' when it is not a public website. A name, a password, a port and everything behind ? and # are never passed on. */
  function webOf(text) {
    var v = String(text == null ? '' : text).trim(), url;
    if (!v || v.length > WEB_MAX || /\s/.test(v)) return '';
    try { url = new URL(/^https?:\/\//i.test(v) ? v : 'https://' + v); } catch (e) { return ''; }
    if (url.username || url.password || url.port || !HOST_RE.test(url.hostname) || INSIDE_RE.test(url.hostname)) return '';
    var home = url.protocol + '//' + url.hostname, whole = home + (url.pathname === '/' ? '' : url.pathname);
    return whole.length <= WEB_MAX ? whole : home;
  }

  /** The message for the AI: about the company once its website is known, else the questions as before. */
  function message(state, tr) {
    var web = webOf(state.web);
    return web ? tr('build.advisor.webMessage').replace('{web}', function () { return web; }) : tr('build.advisor.message');
  }

  /** The prefilled links ('' = no link). */
  function links(cfg, text) { return { claude: M.claudeLink(cfg.claudeUrl, text), chatgpt: M.claudeLink(cfg.chatgptUrl, text) }; }

  function isWrong(state) { return !!String(state.web || '').trim() && !webOf(state.web); }

  /** The field. The complaint stands there from the beginning and is only hidden, so that typing needs no repaint: the click that follows would be lost with the old link. */
  function field(state, tr, esc) {
    var wrong = isWrong(state);
    return '<div class="field"><label for="f-web">' + esc(tr('build.web.label')) + '</label><input id="f-web" type="text" inputmode="url" autocomplete="url" autocapitalize="none" spellcheck="false" maxlength="' + WEB_MAX + '" data-field="web" value="' + esc(state.web || '') + '" aria-describedby="hint-web' + (wrong ? ' err-web' : '') + '"' + (wrong ? ' aria-invalid="true"' : '') + '>'
      + '<p class="hint" id="hint-web">' + esc(tr('build.web.hint')) + '</p><p class="err" id="err-web" role="status"' + (wrong ? '' : ' hidden') + '>' + esc(tr('build.web.bad')) + '</p></div>';
  }

  /** The person typed (`done` = left the field): the links on the page lead to the new message at once, a complaint waits until they are finished. */
  function type(state, value, page, cfg, tr, done) {
    state.web = value;
    var to = links(cfg, message(state, tr)), wrong = isWrong(state), input = page.querySelector('#f-web'), err = page.querySelector('#err-web');
    Object.keys(to).forEach(function (k) { var a = page.querySelector('#advise-' + k); if (a) { if (to[k]) a.setAttribute('href', to[k]); else a.removeAttribute('href'); } }); // never the link of an address that is not there any more
    var copy = page.querySelector('#advisor-message'); if (copy) copy.value = message(state, tr);
    if (!err || (wrong && !done)) return;
    err.hidden = !wrong;
    input.setAttribute('aria-describedby', 'hint-web' + (wrong ? ' err-web' : ''));
    if (wrong) input.setAttribute('aria-invalid', 'true'); else input.removeAttribute('aria-invalid');
  }

  return { webOf: webOf, message: message, links: links, field: field, type: type, WEB_MAX: WEB_MAX };
});

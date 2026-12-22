// ui/js/composer.js — the secret composer of the dashboard (T10f, #260). It runs ONLY in the browser of the person: it turns the id and the token of every role into the lines `NAME=value` of one secret.
// Nothing leaves this file: no request of any kind, nothing is stored, no cookie. The fields are cleared after the text is copied. A classic script (window.TeamwainComposer) and a CommonJS module (tests).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./render.js'));
  else root.TeamwainComposer = factory(root.TeamwainRender);
})(typeof self !== 'undefined' ? self : this, function (R) {
  'use strict';
  var ID_RE = /^trig_[A-Za-z0-9]+$/;
  var TOKEN_RE = /^sk-ant-[A-Za-z0-9_-]+$/;

  /** '' (fine), 'empty' or 'shape'. The value is trimmed first (a paste often brings a space or a line break); a value with a space or a line break inside is a wrong shape (it would add a line to the secret). */
  function check(kind, value) {
    var v = String(value == null ? '' : value).trim();
    if (!v) return 'empty';
    return (kind === 'id' ? ID_RE : TOKEN_RE).test(v) ? '' : 'shape';
  }
  /** The lines of the roles whose both fields are fine, in the order of the roles. @param {{role,idName,tokenName}[]} roles @param {Object<string,{id:string,token:string}>} values */
  function lines(roles, values) {
    var out = [];
    (roles || []).forEach(function (r) {
      var v = (values && values[r.role]) || {};
      if (check('id', v.id) === '' && check('token', v.token) === '') out.push(r.idName + '=' + String(v.id).trim() + '\n' + r.tokenName + '=' + String(v.token).trim());
    });
    return out.join('\n');
  }
  /** What to say about one pair of fields: { id, token } each '' | 'empty' | 'shape' | 'missing'. Nothing is said about a role that is untouched; one filled field asks for the other. */
  function problems(v) {
    var id = check('id', v && v.id); var token = check('token', v && v.token);
    if (id === 'empty' && token === 'empty') return { id: '', token: '' };
    return { id: id === 'empty' ? 'missing' : id, token: token === 'empty' ? 'missing' : token };
  }

  // ---- the part that touches the page (event delegation on the container, so it survives a repaint) ----
  function fields(box) { return Array.prototype.slice.call(box.querySelectorAll('input[data-composer]')); }
  function valuesOf(box) {
    var out = {};
    fields(box).forEach(function (f) { var r = f.getAttribute('data-role'); out[r] = out[r] || { id: '', token: '' }; out[r][f.getAttribute('data-composer')] = f.value; });
    return out;
  }
  /** Values typed so far, kept in a variable only while the page is repainted (language switch, new status); never in a storage. */
  function snapshot(box) { return box ? valuesOf(box) : null; }
  function restore(box, saved) {
    if (!box || !saved) return;
    fields(box).forEach(function (f) { var v = saved[f.getAttribute('data-role')]; if (v) f.value = v[f.getAttribute('data-composer')] || ''; });
    refresh(box, box.getAttribute('data-lang') || 'en');
  }
  function refresh(box, lang) {
    var roles = JSON.parse(box.getAttribute('data-roles') || '[]');
    var values = valuesOf(box);
    var ready = 0;
    roles.forEach(function (r) {
      var p = problems(values[r.role]);
      ['id', 'token'].forEach(function (k) {
        var el = box.querySelector('[data-err="' + r.role + '-' + k + '"]');
        if (el) el.textContent = p[k] ? R.tr(lang, 'secret.err.' + p[k] + '.' + k) : '';
      });
      if (lines([r], values)) ready += 1;
    });
    var text = lines(roles, values);
    box.querySelector('[data-composer-out]').value = text;
    box.querySelector('[data-composer-copy]').disabled = !text;
    box.querySelector('[data-composer-msg]').textContent = R.tr(lang, 'secret.ready', { n: ready, total: roles.length });
  }
  function clearAll(box) { fields(box).forEach(function (f) { f.value = ''; }); box.querySelector('[data-composer-out]').value = ''; }
  function copy(box, lang, doc, nav) {
    var out = box.querySelector('[data-composer-out]');
    var text = out.value;
    var msg = box.querySelector('[data-composer-msg]');
    if (!text) return;
    function done() { clearAll(box); refresh(box, lang); msg.textContent = R.tr(lang, 'secret.copied', { name: box.getAttribute('data-name') }); }
    function manual() {
      try { out.focus(); out.select(); if (doc.execCommand('copy')) { done(); return; } } catch (e) { /* falls through to the message */ }
      msg.textContent = R.tr(lang, 'secret.copyFailed');
    }
    if (nav && nav.clipboard && nav.clipboard.writeText) nav.clipboard.writeText(text).then(done, manual); else manual();
  }
  /** Wires the composer once; `getLang` gives the current language. @param {Element} container the element that holds the screens */
  function bind(container, getLang, doc, nav) {
    container.addEventListener('input', function (e) { var box = e.target.closest && e.target.closest('[data-composer-box]'); if (box && e.target.hasAttribute('data-composer')) refresh(box, getLang()); });
    container.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('[data-composer-copy]'); if (b) copy(b.closest('[data-composer-box]'), getLang(), doc, nav); });
  }
  return { check: check, lines: lines, problems: problems, snapshot: snapshot, restore: restore, bind: bind, refresh: refresh };
});

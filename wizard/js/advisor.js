// wizard/js/advisor.js — reads the result block of the advisor with the EXISTING parser of the factory (core/profiles/advisor-result.mjs, the same one the issue form field `advisor` uses) (T28c, #467).
// The parser is an ES module of the factory, copied next to the page by scripts/wizard/stage.mjs (`vendor/profiles/`); there is no second parser here. Pure apart from the injected loader.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./model.js'));
  else root.WizardAdvisor = factory(root.WizardModel);
})(typeof self !== 'undefined' ? self : this, function (M) {
  'use strict';

  /** The parser measures text with Buffer (Node); a browser has none: a tiny stand-in with the one method it calls. */
  function ensureByteLength() {
    if (typeof globalThis.Buffer === 'undefined') globalThis.Buffer = { byteLength: function (s) { return new TextEncoder().encode(String(s)).length; } };
  }
  function browserLoader() { return import('../vendor/profiles/advisor-result.mjs'); }

  /** @param {() => Promise<{ parseAdvisorResult: Function }>} [loader] module loader (tests inject the module of the repository) */
  function createAdvisor(loader) {
    var load = loader || browserLoader;
    var mod = null;
    return {
      /** @returns {Promise<{ ok: true, prefill: object, result: object, text: string } | { ok: false, error: { code: string, path: string } }>} */
      parse: function (text) {
        ensureByteLength();
        var p = mod ? Promise.resolve(mod) : load().then(function (m) { mod = m; return m; });
        return p.then(function (m) {
          var r = m.parseAdvisorResult(String(text == null ? '' : text));
          if (!r.ok) return { ok: false, error: { code: r.errors[0].code, path: r.errors[0].path || '' } };
          return { ok: true, prefill: M.prefillFromAdvisor(r.result), result: r.result, text: String(text) };
        }, function () { return { ok: false, error: { code: 'unavailable', path: '' } }; });
      },
    };
  }
  return { createAdvisor: createAdvisor };
});

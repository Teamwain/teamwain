// deploy/start/prehled/js/api.js — what the signed-in overview asks of the server (T86b5, #978). The routes and shapes are described in worker/src/desk.mjs; a test runs this file against that Worker.
// The one-time code, the sign-in address and "who am I" go through the wizard's own client (wizard/js/api.js, published next to this page). The key of the session is kept in THIS tab only, under a name of
// its own: the wizard lives on the same address and its session must survive. No GitHub token ever reaches the page.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TeamwainDeskApi = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var SESSION_KEY = 'teamwain.prehled.session';
  var KEEP_KEY = 'teamwain.prehled.keep';
  /** The longest text the server takes (LIMITS of worker/src/desk-text.mjs; a test compares). */
  var TEXT_MAX = 4000;
  var LIMIT_MS = 30000;
  /** Answers of the server with a sentence of their own (`why.<code>` in strings.js). */
  var KNOWN = ['already-open', 'app-not-installed', 'change', 'change-closed', 'change-moved', 'change-elsewhere', 'no-approve-step', 'no-project', 'not-admin', 'not-invited', 'project-language', 'rate-limited', 'repo', 'session-kind', 'note', 'text'];

  /** What happened, as a name of a sentence. `wrote`: a write without a clear answer may have got through, so it is never called a failure. */
  function problemOf(e, wrote) {
    var status = e && e.status, code = e && e.code;
    if (status === 401) return 'expired';
    if (KNOWN.indexOf(code) >= 0) return code;
    if (status === 404) return 'off';
    if (status === 429) return 'rate-limited';
    if (wrote && (!status || status >= 500)) return 'unsure';
    return !status || status === 503 ? 'down' : 'other';
  }

  /** One value of this tab; a browser that forbids the storage keeps it in memory only. */
  function tabValue(area, key) {
    var held = null;
    try { held = area ? area.getItem(key) : null; } catch (e) { held = null; }
    return {
      get: function () { return held; },
      set: function (v) { held = v; try { if (v === null) area.removeItem(key); else area.setItem(key, v); } catch (e) { /* memory only */ } },
    };
  }

  /** @param {{ base?: string, fetch?: Function, area?: object, wizard: object, limitMs?: number }} o `area` = sessionStorage, `wizard` = WizardApi */
  function createApi(o) {
    var base = String(o.base || '').replace(/\/+$/, '');
    var doFetch = o.fetch || fetch.bind(globalThis);
    var session = tabValue(o.area, SESSION_KEY);
    var storage = { getItem: session.get, setItem: function (k, v) { session.set(v); }, removeItem: function () { session.set(null); } };
    var client = function () { return o.wizard.createApi({ base: base, fetch: doFetch, storage: storage, limitMs: o.limitMs }); }; // it reads the key when it is made

    function call(method, path, body, bare) {
      var headers = { Accept: 'application/json' };
      if (session.get() && !bare) headers.Authorization = 'Bearer ' + session.get();
      var stop = new AbortController(), late = setTimeout(function () { stop.abort(); }, o.limitMs || LIMIT_MS);
      var init = { method: method, headers: headers, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: stop.signal };
      if (body) { headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
      var answer = doFetch(base + path, init).then(function (res) {
        if (res.status === 204) return null;
        if (res.ok) return res.json();
        return res.json().catch(function () { return null; }).then(function (b) { throw Object.assign(new Error('http ' + res.status), { status: res.status, code: b && typeof b.error === 'string' ? b.error : '' }); });
      });
      var ended = function () { clearTimeout(late); };
      answer.then(ended, ended);
      return answer;
    }

    return {
      loginUrl: client().loginUrl() + '?to=desk',
      hasSession: function () { return !!session.get(); },
      forget: function () { session.set(null); },
      exchangeCode: function (code) { return client().exchangeCode(code); },
      me: function () { return client().me(); },
      /** Is the overview switched on? Asked without a key: switched off = 404, on = "who are you" (401). Anything else is no answer. */
      isOn: function () { return call('GET', '/api/desk/overview', null, true).then(function () { return true; }, function (e) { if (e.status === 401) return true; if (e.status === 404) return false; throw e; }); },
      /** The session is bound to one project from now on, under a new key. */
      open: function (repo) { return call('POST', '/api/desk/open', { repo: repo }).then(function (r) { if (!r || typeof r.token !== 'string' || !r.token) throw new Error('no token'); session.set(r.token); return r; }); },
      overview: function () { return call('GET', '/api/desk/overview'); },
      change: function (n) { return call('GET', '/api/desk/changes/' + Number(n)); },
      approve: function (b) { return call('POST', '/api/desk/approve', b); },
      giveBack: function (b) { return call('POST', '/api/desk/return', b); },
      idea: function (b) { return call('POST', '/api/desk/idea', b); },
      /** -> did the server end the session? (401 = it was over already) The key is thrown away either way. */
      logout: function () { var end = call('POST', '/api/logout', {}); session.set(null); return end.then(function () { return true; }, function (e) { return e.status === 401; }); },
    };
  }
  return { createApi: createApi, problemOf: problemOf, tabValue: tabValue, KNOWN: KNOWN, SESSION_KEY: SESSION_KEY, KEEP_KEY: KEEP_KEY, TEXT_MAX: TEXT_MAX };
});

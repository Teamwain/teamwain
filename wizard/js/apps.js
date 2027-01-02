// wizard/js/apps.js — "My apps" (0.14.0): a gallery of the apps of the person or of the company, with a picture of each. What waits for the person goes first and has an orange edge.
// The picture was made by the project itself (worker/src/picture.mjs); without one the drawing of its plan stands there, and without that its name. A state is said only when our server said it: "finished" is never claimed, the last change is shown instead.
// Pure functions and HTML strings, every value escaped; `create` is the glue of side.js. The same file runs in the browser (window.WizardApps) and in the tests (CommonJS). Texts: `apps.*` of locales/<lang>/wizard.json.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./look.js'));
  else root.WizardApps = factory(root.WizardLook);
})(typeof self !== 'undefined' ? self : this, function (LK) {
  'use strict';

  /** So many pictures are asked for, one after another: our server answers 60 questions a minute to one person, and the steps need some of them too. */
  var PICTURES = 24;
  var PICTURE_RE = /^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/;
  var WAITS = ['ask', 'plan', 'review'], TONES = 3;

  /** `sklad-naradi` -> `Sklad naradi`: the name of a project is all we know before its plan. */
  function titleOf(ref) { var name = String(ref).split('/').pop().replace(/[-_]+/g, ' ').trim(); return name.charAt(0).toUpperCase() + name.slice(1); }
  function firmOf(ref) { var at = String(ref).indexOf('/'); return at < 0 ? '' : ref.slice(0, at); }
  function dayOf(ms, lang) { try { return new Date(ms).toLocaleDateString(lang, { day: 'numeric', month: 'long', year: 'numeric' }); } catch (e) { return ''; } }
  /** The same app has the same colour every time. */
  function toneOf(ref) { var n = 0; String(ref).split('').forEach(function (c) { n = (n * 31 + c.charCodeAt(0)) % 9973; }); return n % TONES; }

  /** The apps in the order of our server; `only` = '' all, 'me' mine, 'firm' those of companies. */
  function listed(gallery, only) {
    return ((gallery || {}).projects || []).map(function (ref, i) { return Object.assign({ ref: ref }, (gallery.apps || [])[i]); })
      .filter(function (a) { return !only || (only === 'me') === !firmOf(a.ref); });
  }
  /** Both kinds are there: only then there is something to switch. */
  function isMixed(gallery) { return listed(gallery, 'me').length > 0 && listed(gallery, 'firm').length > 0; }

  /** `{ picture, look }` of our server, read again. null = nothing that may be shown. */
  function shown(got) {
    var p = got && typeof got.picture === 'string' && PICTURE_RE.test(got.picture) ? got.picture : '';
    var look = p ? null : LK.read(got && got.look); return p || look ? { picture: p, look: look } : null;
  }
  function pictureOf(a, state, tr, h) {
    var got = (state.pictures || {})[a.ref];
    if (got && got.picture) return '<img src="' + h.esc(got.picture) + '" alt="" width="640" height="400">';
    if (got && got.look) return LK.svg(got.look, h.esc, '').replace('viewBox="-6 -6 252 452" role="img" aria-label=""', 'class="look-top" viewBox="2 24 236 148" preserveAspectRatio="xMidYMin slice" aria-hidden="true"'); // the top of the drawn phone
    return '<span class="plate tone' + toneOf(a.ref) + '" aria-hidden="true">' + h.esc(titleOf(a.ref)) + '</span>';
  }

  function stateOf(a, tr, lang) {
    var key = { ask: 'apps.ask', plan: 'apps.plan', review: 'apps.review', building: 'apps.building' }[a.at], day = a.changed ? dayOf(a.changed, lang) : '';
    return key ? tr(key) : day ? tr('apps.changed', { day: day }) : '';
  }

  function card(a, state, tr, h) {
    var waits = WAITS.indexOf(a.at) >= 0, firm = firmOf(a.ref), open = state.gallery.opening;
    return '<button type="button" class="app-card' + (waits ? ' waits' : '') + '" data-action="open-app" data-repo="' + h.esc(a.ref) + '" id="app-' + h.esc(a.ref) + '"' + (open ? ' disabled' : '') + '><span class="app-picture">' + pictureOf(a, state, tr, h) + '</span><span class="app-words"><b>' + h.esc(titleOf(a.ref)) + '</b>'
      + (firm ? '<span class="hint">' + h.esc(firm) + '</span>' : '') + '<span class="app-state">' + h.esc(open === a.ref ? tr('project.mine.opening') : stateOf(a, tr, state.lang)) + '</span></span></button>';
  }
  function fresh(tr, h) { return '<button type="button" class="app-card fresh" data-action="create-app"><span class="plus" aria-hidden="true">+</span><b>' + h.esc(tr('apps.new')) + '</b></button>'; }

  function render(state, tr, cfg, h) {
    var esc = h.esc, g = state.gallery || {}, head = '<h2>' + esc(tr('tab.apps')) + '</h2>';
    if (!state.login || g.expired) return head + '<p class="lead">' + esc(tr('apps.signin')) + '</p><a class="btn main" data-action="login" href="' + esc(cfg.loginUrl || '#') + '">' + esc(tr('project.login')) + '</a>';
    if (g.failed) return head + '<section class="card failure" role="alert"><p>' + esc(tr('err.network')) + '</p><button type="button" class="btn main" data-action="apps-again">' + esc(tr('project.check.retry')) + '</button></section>';
    if (!g.projects) return head + '<p class="checking" role="status">' + esc(tr('project.mine.loading')) + '</p>';
    var mixed = isMixed(g), only = mixed ? state.appsOnly || 'firm' : '', list = listed(g, only);
    var pick = function (k) { return '<button type="button" class="btn" data-action="apps-only" data-only="' + k + '" aria-pressed="' + (only === k) + '">' + esc(tr('apps.only.' + k)) + '</button>'; };
    return '<div class="app-head">' + head + (mixed ? '<div class="two-way" role="group" aria-label="' + esc(tr('tab.apps')) + '">' + pick('firm') + pick('me') + '</div>' : '') + '</div>'
      + (list.length ? '' : '<p class="lead">' + esc(tr('apps.none')) + '</p>') + '<div class="app-grid">' + list.map(function (a) { return card(a, state, tr, h); }).join('') + fresh(tr, h) + '</div>'
      + '<details class="help" id="apps-missing"' + (state.missingOpen ? ' open' : '') + '><summary class="link">' + esc(tr('project.mine.name')) + '</summary><p>' + esc(tr('project.mine.why')) + '</p>' + (h.access ? h.access(g.installationId) : '') + '</details>';
  }

  /** `o`: state, api(), paint(). The list is read each time the tab is opened; the pictures come one after another and stay for this page. */
  function create(o) {
    var state = o.state, turn = 0; state.pictures = {};
    function pictures(list, mine) {
      var left = list.filter(function (a) { return !(a.ref in state.pictures); }).slice(0, PICTURES);
      var next = function () {
        var a = left.shift(); if (!a || mine !== turn) return Promise.resolve();
        return o.api().picture(a.ref).then(function (r) { state.pictures[a.ref] = shown(r); if (state.pictures[a.ref] && mine === turn) o.paint(); return next(); }, function (err) { if (err && (err.status === 401 || err.status === 429)) return undefined; return next(); }); // no picture is no trouble: the name stands there
      };
      return next();
    }
    function load() {
      var mine = turn += 1; if (!state.login) { o.paint(); return Promise.resolve(); }
      if (!state.gallery || !state.gallery.projects) state.gallery = {}; o.paint();
      return o.api().mine().then(function (r) { if (mine !== turn) return null; state.gallery = { projects: r.projects, apps: r.apps || [], installationId: r.installationId }; o.paint(); return pictures(listed(state.gallery), mine); },
        function (err) { if (mine !== turn) return; state.gallery = err && err.status === 401 ? { expired: true } : { failed: true }; o.paint(); });
    }
    return { load: load, stop: function () { turn += 1; } };
  }

  return { PICTURES: PICTURES, titleOf: titleOf, firmOf: firmOf, toneOf: toneOf, listed: listed, isMixed: isMixed, shown: shown, render: render, create: create };
});

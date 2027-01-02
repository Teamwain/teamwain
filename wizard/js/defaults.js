// wizard/js/defaults.js — what the person chose once holds for every next app (0.14.0): whose the apps are, what kind, when the AI works. It is filled in from the start, so nobody has to choose anything.
// Kept in this browser only and never sent by itself. Pure functions and the one place in the storage; the same file runs in the browser (window.WizardDefaults) and in the tests (CommonJS).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./model.js'), require('./langs.js'), require('./leave.js'));
  else root.WizardDefaults = factory(root.WizardModel, root.WizardLangs, root.WizardLeave);
})(typeof self !== 'undefined' ? self : this, function (M, L, LV) {
  'use strict';

  var KEY = 'teamwain.wizard.defaults';
  /** The answers about the app that stand in Settings. `audience` is not asked any more: it follows from whose the app is (`audienceOf`). */
  var ANSWERS = ['kind', 'devices', 'data', 'audience'];

  function listOf(name) { return { kind: M.KINDS, devices: Object.keys(M.DEVICE_ANSWERS), data: M.DATA_ANSWERS, audience: M.AUDIENCES }[name]; }
  function parse(text) { try { var d = JSON.parse(text || 'null'); return d && typeof d === 'object' && !Array.isArray(d) ? d : {}; } catch (e) { return {}; } }

  /** What is kept, each value checked again: the storage of a browser is no proof of anything. */
  function read(win, login) {
    var d = {}; try { d = parse(win.localStorage.getItem(KEY)); } catch (e) { /* blocked: nothing is kept */ }
    if (LV.isOld(win, d.left)) { d = {}; try { win.localStorage.removeItem(KEY); } catch (e) { /* blocked */ } }
    var out = { place: d.place === 'me' || d.place === 'company' ? d.place : '', company: typeof d.company === 'string' && M.ACCOUNT_RE.test(d.company) ? d.company : '', window: typeof d.window === 'string' ? d.window : '', who: typeof d.who === 'string' ? d.who : '' };
    if (!login || out.who !== L.markOf(login)) out.place = out.company = '';
    if (out.place === 'company' && !out.company) out.place = '';
    var others = !!login && !!out.who && out.who !== L.markOf(login); if (others) out.window = '';
    ANSWERS.forEach(function (k) { out[k] = !others && listOf(k).indexOf(d[k]) >= 0 ? d[k] : ''; });
    return out;
  }

  /** Written from what the page shows now. Whose the apps are only once it was used (`placed`): a name half typed is no choice; it belongs to the GitHub account that said it. `only` = the one field that was changed. */
  function save(win, state, placed, only) {
    var was = read(win, state.login); if (!state.login && was.who) return was; // CH69: nobody is signed in, and these belong to somebody
    var hours = !only || /window/i.test(only), d = { window: hours && M.aiWindowOf(state) ? state.ai.window : was.window, place: was.place, company: was.company, who: L.markOf(state.login) };
    ANSWERS.forEach(function (k) { d[k] = !only || only === k ? state.build[k] || '' : was[k]; });
    if (placed) { d.place = state.solo ? 'me' : 'company'; d.company = state.solo ? was.company : state.company; }
    if (!LV.isOver(win)) try { win.localStorage.setItem(KEY, JSON.stringify(LV.seen(win) ? Object.assign({ left: LV.seen(win) }, d) : d)); } catch (e) { /* blocked: this page only */ }
    return d;
  }

  /** A new app begins with them. An idea that is being written keeps its own answers; whose the project is holds only where nothing was started yet. */
  function apply(state, d) {
    if (state.visit || M.isStarted(state) || state.project.name) return;
    if (!state.build.description) { ANSWERS.forEach(function (k) { if (d[k]) state.build[k] = d[k]; }); if (d.window) { var was = state.ai.window; state.ai.window = d.window; if (!M.aiWindowOf(state)) state.ai.window = was; } }
  }

  /** What another person of this browser chose was filled in before the sign-in said who is here: it goes again. An idea that is being written keeps its answers. */
  function forget(state, d) {
    if (!d || !d.who || d.who === L.markOf(state.login) || state.visit || M.isStarted(state) || state.project.name || state.build.description) return;
    var fresh = M.initialState(state.lang); ANSWERS.forEach(function (k) { if (d[k] && state.build[k] === d[k]) state.build[k] = fresh.build[k]; });
    if (d.window && state.ai.window === d.window) state.ai.window = fresh.ai.window;
  }

  /** After the sign-in: where this person's apps go. A question that is being answered in this tab is not answered by another one (T101a). */
  function place(state, d) {
    if (!state.login || state.visit || state.returning || M.isStarted(state) || state.project.name || state.screen !== 'build') return;
    if (d.place === 'me') state.solo = true;
    if (d.place === 'company' && !state.solo && !state.company) state.company = d.company;
  }

  /** Who will use the app, for the AI that writes the plan: the person said it in Settings or by a pasted result, else a project of a company is for the team. The plan shows it and waits for a "yes". */
  function audienceOf(state) { return state.build.audience || (M.companyOf(state) ? 'team' : 'me'); }

  return { KEY: KEY, read: read, save: save, apply: apply, forget: forget, place: place, audienceOf: audienceOf };
});

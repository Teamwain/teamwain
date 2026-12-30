// wizard/js/budget.js — "Public or private repository? Minutes and budget" part of the last wizard step (T69i, #716): what a project roughly spends on GitHub Actions and how to set a spending limit.
// Pure data and functions (no DOM, no network, no storage); the same file runs in the browser (window.WizardBudget) and in the tests (CommonJS). Texts: locales/<lang>/wizard.json (`budget.*`).
// Nothing is read from the billing API; the person is only pointed to the GitHub page where the limit is set. Only `visibility` and `plan` are kept (in memory, by the caller).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WizardBudget = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Verified 2026-12-19 https://docs.github.com/en/billing/concepts/product-billing/github-actions : private repositories get an included amount in USD (not minutes); public repositories use standard runners for free.
  var PLAN_INCLUDED_USD = { free: 12, pro: 18, team: 18 };
  var RATE_USD_PER_MIN = { linux: 0.006, windows: 0.010, macos: 0.062 };
  // Verified 2026-12-19 https://docs.github.com/en/billing/how-tos/set-up-budgets : Budgets and alerts -> New budget -> "Stop usage when budget limit is reached".
  var BUDGETS_URL = 'https://github.com/settings/billing';
  /**
   * What one private project uses a month, the ONLY place of these numbers in the wizard: one part was measured (`part` = its counted minutes), the months follow from it. `basis` = where a month comes from: `computed` = calculated from the jobs that run by themselves, `estimate` = the measured part times the working days. `source` = where the measurement is described (a test compares every number with it), `date` = the day it was finished.
   * It holds for a project the wizard sets up with Claude (`ai.mode: chat-task`): there the Dispatcher runs only by hand.
   */
  var MEASURED = { date: '2026-12-29', source: 'docs/servery.md', part: 25, rows: [{ id: 'idle', minutes: 45, basis: 'computed' }, { id: 'one', minutes: 600, basis: 'estimate' }, { id: 'three', minutes: 1700, basis: 'estimate' }, { id: 'five', minutes: 2800, basis: 'estimate' }] };
  /** Does the Dispatcher really run by the clock? Only with an AI the wizard connects without `chat-task` (buildAnswers of model.js sends that mode for Claude alone). */
  function ticks(choice) { return choice === 'chatgpt' || choice === 'copilot'; }
  // Mirrors ACTIONS_DEFAULTS.cron in core/dispatch/actions-config.mjs ('*/15 * * * *') and the "actions" column of docs/servery.md (1-2 min per run); a test compares the cron with the source.
  var TICK_EVERY_MIN = 15;
  var TICK_RUN_MIN = { low: 1, high: 2 };
  var TICKS_PER_MONTH = Math.round(30 * 24 * 60 / TICK_EVERY_MIN);
  // Monthly Linux minutes of the Dispatcher run through GitHub Actions (2 880-5 760); a range, never a promise. PR checks come on top.
  var ESTIMATE = { low: TICKS_PER_MONTH * TICK_RUN_MIN.low, high: TICKS_PER_MONTH * TICK_RUN_MIN.high };
  var VISIBILITIES = ['public', 'private'];
  var PLANS = ['free', 'pro', 'team'];

  function approxMinutes(usd) { return Math.round(usd / RATE_USD_PER_MIN.linux); }
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  /** Every number of the texts as a person of this language writes it: the measured ones, the range of the Dispatcher, the included minutes and how many new parts the free ones cover, and the day of the measurement. */
  function wordsOf(lang) {
    var n = new Intl.NumberFormat(lang || 'en'), out = { low: n.format(ESTIMATE.low), high: n.format(ESTIMATE.high), free: n.format(approxMinutes(PLAN_INCLUDED_USD.free)), paid: n.format(approxMinutes(PLAN_INCLUDED_USD.pro)), usd: n.format(PLAN_INCLUDED_USD.free), part: n.format(MEASURED.part), parts: n.format(Math.round(approxMinutes(PLAN_INCLUDED_USD.free) / MEASURED.part)) };
    out.date = new Intl.DateTimeFormat(lang || 'en', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(MEASURED.date + 'T00:00:00Z'));
    MEASURED.rows.forEach(function (r) { out[r.id] = n.format(r.minutes); });
    return out;
  }

  /** `ticks` = the Dispatcher runs by the clock (see above), `lang` = how numbers are written. `visibility` 'public'|'private', `hasServer` true|false, `plan` 'free'|'pro'|'team'; anything else = not answered. Not answered visibility: no steps. */
  function budgetPlan(o) {
    o = o || {};
    var vis = VISIBILITIES.indexOf(o.visibility) >= 0 ? o.visibility : undefined;
    var plan = PLANS.indexOf(o.plan) >= 0 ? o.plan : undefined;
    var out = { steps: [], required: false, included: null, includedMinutes: 0, estimate: o.ticks === true ? { low: ESTIMATE.low, high: ESTIMATE.high } : null, budgetsUrl: BUDGETS_URL, vars: {} };
    var usd = plan ? PLAN_INCLUDED_USD[plan] : 0;
    out.vars = Object.assign(wordsOf(o.lang), { rate: RATE_USD_PER_MIN.linux, usd: usd, minutes: usd ? approxMinutes(usd) : 0, url: BUDGETS_URL });
    if (!vis) return out;
    if (vis === 'public') {
      out.steps = ['budget.public.free', 'budget.public.optional'];
    } else {
      out.required = true;
      out.steps.push(o.ticks === true ? 'budget.private.estimate' : 'budget.private.measured'); // a server of the person changes neither: it takes over only their own tests
      if (plan) {
        out.included = { usd: usd, approxLinuxMinutes: approxMinutes(usd) }; out.includedMinutes = out.included.approxLinuxMinutes; out.steps.push('budget.private.included');
        if (o.ticks === true && out.included.approxLinuxMinutes < ESTIMATE.high) out.steps.push('budget.private.over');
      }
      out.steps.push('budget.private.setBudget');
    }
    if (o.hasServer === true) out.steps.push('budget.server.ci');
    return out;
  }

  /** The section HTML. Only values from the fixed lists reach the markup; every text is escaped. `state.budgetVis`, `state.budgetPlan`, `state.hasServer` ('yes'|'no'). */
  function renderBudget(state, tr) {
    state = state || {};
    var p = budgetPlan({ visibility: state.budgetVis, plan: state.budgetPlan, hasServer: state.hasServer === 'yes', ticks: ticks((state.ai || {}).choice), lang: state.lang });
    var vis = VISIBILITIES.indexOf(state.budgetVis) >= 0 ? state.budgetVis : '';
    var pick = VISIBILITIES.map(function (k) {
      var on = vis === k;
      return '<label class="card choice' + (on ? ' on' : '') + '"><input type="radio" name="budgetVis" data-field="budgetVis" value="' + k + '"' + (on ? ' checked' : '') + '><span class="ct">' + esc(tr('budget.' + k)) + '</span></label>';
    }).join('');
    var plan = PLANS.indexOf(state.budgetPlan) >= 0 ? state.budgetPlan : '';
    var select = vis === 'private'
      ? '<label for="budget-plan">' + esc(tr('budget.plan.label')) + '</label><select id="budget-plan" data-field="budgetPlan"><option value=""' + (plan ? '' : ' selected') + '>' + esc(tr('budget.plan.choose')) + '</option>'
        + PLANS.map(function (k) { return '<option value="' + k + '"' + (plan === k ? ' selected' : '') + '>' + esc(tr('budget.plan.' + k)) + '</option>'; }).join('') + '</select>'
      : '';
    var steps = p.steps.length ? '<ol class="how">' + p.steps.map(function (k) { return '<li>' + esc(tr(k, p.vars)) + '</li>'; }).join('') + '</ol>' : '';
    var a = p.steps.length ? '<p><a class="btn" href="' + esc(p.budgetsUrl) + '" target="_blank" rel="noopener noreferrer">' + esc(tr('budget.link')) + '</a></p>' : '';
    return '<section class="card budget"><h3>' + esc(tr('budget.title')) + '</h3><p class="hint">' + esc(tr('budget.lead')) + '</p><div class="cards two">' + pick + '</div>' + select + steps + a + '</section>';
  }

  return { MEASURED: MEASURED, ticks: ticks, wordsOf: wordsOf, budgetPlan: budgetPlan, renderBudget: renderBudget, PLAN_INCLUDED_USD: PLAN_INCLUDED_USD, RATE_USD_PER_MIN: RATE_USD_PER_MIN, BUDGETS_URL: BUDGETS_URL, ESTIMATE: ESTIMATE, TICK_EVERY_MIN: TICK_EVERY_MIN, TICK_RUN_MIN: TICK_RUN_MIN, VISIBILITIES: VISIBILITIES, PLANS: PLANS };
});

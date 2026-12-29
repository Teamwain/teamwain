// T69h (#650): impure part of the minutes watch — reads the month's usage, decides, notifies, optionally opens the brake issue (same label as brake-train).
// T280 (#1641): from WARN_PCT up it also opens one issue a month in the language of the project (minutes-warning.mjs). `project` = teamwain.config.json (language).
// Fail open: any read error = no brake, only a log line. DRY_RUN writes nothing (no issue, no label, no notification).
import { estimateActionsMinutes, monthStartIso } from '#core/train/actions-minutes.mjs';
import { openWarning } from '#core/train/minutes-warning.mjs';
import { pickLanguage } from '#core/i18n/index.mjs';
import { accountOf, BRAKE_DEFAULT_PLAN, minutesLevel, quotaFor, watchDecision, watchMode, MINUTES_BRAKE_MARKER, watchLine, watchText } from '#core/train/minutes-watch.mjs';

export const MONTH_MAX_RUNS = 300;

export async function runMinutesWatch({ client, cfg, project, now, dryRun = false, runUrl = '', send, log = console.log, estimate = estimateActionsMinutes, notified = 'none' }) {
  try {
    const mode = watchMode(cfg);
    if (mode === 'off') { log('minuty: hlídač vypnutý'); return { level: 'unknown', skipped: true, mode }; }
    const repo = await client.call('GET', '');
    const included = quotaFor(cfg, { isPublic: repo?.private === false });
    if (Number.isNaN(included)) { log(`minuty: neznámý plán ${String(cfg?.plan).slice(0, 40)} — hlídač nic nedělá`); return { level: 'unknown', skipped: true }; }
    if (!Number.isFinite(included)) { log('minuty: veřejné repo, kvóta neomezená — hlídač nic nedělá'); return { level: 'unknown', skipped: true }; }
    const est = await estimate(client, now, { maxRuns: MONTH_MAX_RUNS, since: monthStartIso(now) });
    const used = est.likely ?? est.minutes; // the warning counts with the likely number, the brake only with what was really counted
    const level = minutesLevel({ used, included });
    const brakeLevel = minutesLevel({ used: est.minutes, included: quotaFor(cfg, { fallback: BRAKE_DEFAULT_PLAN }) });
    const label = cfg?.labels?.platformBrake;
    let brakeOpen = false; let brakeClosedThisMonth = false;
    if (brakeLevel === 'brake' && label) {
      const q = encodeURIComponent(label);
      brakeOpen = (await client.paginate(`/issues?state=open&labels=${q}`)).some((i) => !i.pull_request);
      const since = monthStartIso(now);
      brakeClosedThisMonth = !brakeOpen && (await client.paginate(`/issues?state=closed&labels=${q}&since=${since}`)).some((i) => !i.pull_request && String(i.body ?? '').includes(MINUTES_BRAKE_MARKER) && String(i.closed_at ?? '') >= since);
    }
    const d = watchDecision({ level, brakeOpen, brakeClosedThisMonth, notified });
    const pull = brakeLevel === 'brake' && d.pullBrake && Boolean(label) && mode === 'brake';
    log(watchLine({ used, included, level, incomplete: est.incomplete }));
    let warned = false;
    if ((level === 'warn' || level === 'brake') && !dryRun) {
      try { warned = await openWarning(client, { used, included, now, account: accountOf(cfg), estimated: est.incomplete, planFile: project?.files?.releaseTrain, lang: pickLanguage({ config: project ?? {} }) }); } catch (err) { log(`minuty: upozornění se nepodařilo založit (${String(err?.message ?? err).slice(0, 120)})`); }
    }
    if (pull && !dryRun) {
      await client.call('POST', '/labels', { name: label, color: 'B60205' }).catch(() => {});
      const body = `${MINUTES_BRAKE_MARKER}\nMinuty GitHub Actions ≥ 95 % kvóty plánu (${est.minutes} / ${quotaFor(cfg, { fallback: BRAKE_DEFAULT_PLAN })}). Vlak stojí, dokud je toto issue otevřené.\n\n- běh: ${runUrl || 'neznámý'}\n- uvolnění: zavřete toto issue (nebo admin \`resume\` brake-train)`;
      await client.call('POST', '/issues', { title: 'Platform brake pulled - the train stands (minuty Actions ≥ 95 %)', body, labels: [label] });
    }
    const text = watchText({ level, used, included, now, incomplete: est.incomplete, braked: pull });
    if (d.notify !== 'none' && text && !dryRun) await send([text, runUrl].filter(Boolean).join('\n'));
    return { level, decision: d, pulled: pull && !dryRun, warned, used, included };
  } catch (err) {
    log(`minuty: hlídač selhal (${String(err?.message ?? err).slice(0, 120)}) — bez brzdy`);
    return { level: 'unknown', error: true };
  }
}

// core/train/minutes-warning.mjs — T280 (#1641): the one issue a month that tells a person, in plain words and in the language of the project, that the free checking of changes at GitHub is running out: the app keeps
// running, what this project alone has used (never the state of the whole account, which we do not see) and what can be done, "wait" first. It never says that something must be bought, and it does not speak of an own server.
// Written by the minutes watch (minutes-watch-run.mjs) from WARN_PCT up. Counted in money by the price of the machine: a minute of `ubuntu-slim` is a third of a standard one (actions-minutes.mjs).
import { t } from '#core/i18n/index.mjs';
import { githubAddresses } from '#core/github/host.mjs';
import { COST_LINKS } from '#core/ui/extras.mjs';
import { USD_PER_MIN, monthStartIso } from '#core/train/actions-minutes.mjs';
import { warningMark } from '#core/train/minutes-watch.mjs';

/** Default of `files.releaseTrain` (schemas/teamwain.config.schema.json). */
const PLAN_FILE = 'deploy/release-train.json';

const usd = (minutes) => (minutes * USD_PER_MIN).toFixed(2);

/** The texts by what the project says about its account (`accountOf` in minutes-watch.mjs). Only a written `plan` may promise "free" or leave the card out; without it the text says "if". */
const TEXTS = {
  free: { title: 'title', lead: 'lead', money: 'money', over: 'leadOverFree', ways: ['wayWait', 'wayCard', 'wayPaid'] },
  assumed: { title: 'titlePlain', lead: 'leadOpen', money: 'moneyPlain', over: 'leadOverFree', ways: ['wayWait', 'wayCard', 'wayPaid'] },
  quota: { title: 'titlePlain', lead: 'leadOpen', money: 'moneyPlain', over: 'leadOver', ways: ['wayWait', 'wayCard'] },
  paid: { title: 'titlePlain', lead: 'leadPaid', money: 'moneyPlain', over: 'leadOverPaid', ways: ['wayWait', 'wayLimit'] },
};

/** `used` / `included` = standard minutes; `account` = key of TEXTS; `estimated` = scaled from a part of the runs; `planFile` = where the project writes its `plan`.
 *  From 100 % up nothing is "running out" any more: the text says that the allowance is probably used up and that going on may be charged. */
export function warningIssue({ used, included, now, account = 'assumed', estimated = false, planFile = PLAN_FILE, lang }) {
  const T = (key, values = {}) => t(`train.minutesWarning.${key}`, values, lang);
  const x = Math.round((used / included) * 100);
  const over = x >= 100;
  const texts = TEXTS[account];
  const billing = `${githubAddresses().web}/settings/billing`;
  const ways = over ? ['wayWaitOver', 'wayLimit', ...(account === 'paid' ? [] : ['wayPlan'])] : texts.ways;
  const money = [T(over ? 'moneyOver' : texts.money, { used: usd(used), included: usd(included) }), account === 'assumed' && T('assumed'), estimated && T('estimated')];
  return {
    title: T(over ? 'titleOver' : texts.title),
    body: [warningMark(now), T(over ? texts.over : texts.lead, { x }), money.filter(Boolean).join(' '),
      T('ways'), ways.map((w, i) => `${i + 1}. ${T(w, { url: w === 'wayPaid' ? COST_LINKS.github : billing, file: planFile })}`).join('\n'), T('once')].join('\n\n'),
  };
}

/** Opens the issue unless this month already has one (open or closed). @returns {Promise<boolean>} was it opened */
export async function openWarning(client, { now, ...o }) {
  const mark = warningMark(now);
  const known = await client.paginate(`/issues?state=all&since=${encodeURIComponent(monthStartIso(now))}`);
  if (known.some((i) => !i.pull_request && String(i.body ?? '').includes(mark))) return false;
  await client.call('POST', '/issues', warningIssue({ now, ...o }));
  return true;
}

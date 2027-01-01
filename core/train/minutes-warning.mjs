// core/train/minutes-warning.mjs — T280 (#1641): the one issue a month that tells a person, in plain words and in the language of the project, that the free checking of changes at GitHub is running out: the app keeps
// running, what this project alone has used (never the state of the whole account, which we do not see) and what can be done, "wait" first. It never says that something must be bought, and it does not speak of an own server.
// Written by the minutes watch (minutes-watch-run.mjs) from WARN_PCT up. Counted in money by the price of the machine: a minute of `ubuntu-slim` is a third of a standard one (actions-minutes.mjs).
import { t } from '#core/i18n/index.mjs';
import { githubAddresses } from '#core/github/host.mjs';
import { COST_LINKS } from '#core/ui/extras.mjs';
import { USD_PER_MIN, monthStartIso } from '#core/train/actions-minutes.mjs';
import { periodOf, warningMark } from '#core/train/minutes-watch.mjs';

/** Default of `files.releaseTrain` (schemas/teamwain.config.schema.json). */
const PLAN_FILE = 'deploy/release-train.json';

/** From here up the allowance is "probably used up", no longer "running out". */
const isOver = ({ used, included }) => Math.round((used / included) * 100) >= 100;
/** T287: the hidden mark of a text that already speaks about 100 % and more: the open issue is rewritten at most once a month. */
const overMark = (now) => `<!-- teamwain:minutes-warning-over ${periodOf(now)} -->`;

const usd = (minutes) => (minutes * USD_PER_MIN).toFixed(2);

/** The texts by what the project says about its account (`accountOf` in minutes-watch.mjs). Only a written `plan` may promise "free" or leave the card out; without it the text says "if".
 *  `over` / `overWays` = from 100 % up. */
const TEXTS = {
  free: { title: 'title', lead: 'lead', money: 'money', over: 'leadOverPlanFree', ways: ['wayWait', 'wayCard', 'wayPaid'], overWays: ['wayWaitFree', 'wayCard', 'wayPlan'] },
  assumed: { title: 'titlePlain', lead: 'leadOpen', money: 'moneyPlain', over: 'leadOverFree', ways: ['wayWait', 'wayCard', 'wayPaid'], overWays: ['wayWaitOver', 'wayLimit', 'wayPlan'] },
  quota: { title: 'titlePlain', lead: 'leadOpen', money: 'moneyPlain', over: 'leadOver', ways: ['wayWait', 'wayCard'], overWays: ['wayWaitOver', 'wayLimit', 'wayPlan'] },
  paid: { title: 'titlePlain', lead: 'leadPaid', money: 'moneyPlain', over: 'leadOverPaid', ways: ['wayWaitPaid', 'wayLimitPaid'], overWays: ['wayWaitOver', 'wayLimit'] },
};

/** `used` / `included` = standard minutes; `account` = key of TEXTS; `estimated` = scaled from a part of the runs; `planFile` = where the project writes its `plan`.
 *  From 100 % up nothing is "running out" any more: the text says that the allowance is probably used up and that going on may be charged. */
export function warningIssue({ used, included, now, account = 'assumed', estimated = false, planFile = PLAN_FILE, lang }) {
  const T = (key, values = {}) => t(`train.minutesWarning.${key}`, values, lang);
  const x = Math.round((used / included) * 100);
  const over = isOver({ used, included });
  const texts = TEXTS[account];
  const billing = `${githubAddresses().web}/settings/billing`;
  const ways = over ? texts.overWays : texts.ways;
  const money = [T(over ? 'moneyOver' : texts.money, { used: usd(used), included: usd(included) }), account === 'assumed' && T('assumed'), estimated && T('estimated')];
  return {
    title: T(over ? 'titleOver' : texts.title),
    body: [over ? `${warningMark(now)}\n${overMark(now)}` : warningMark(now), T(over ? texts.over : texts.lead, { x }), money.filter(Boolean).join(' '),
      T('ways'), ways.map((w, i) => `${i + 1}. ${T(w, { url: w === 'wayPaid' ? COST_LINKS.github : billing, file: planFile })}`).join('\n'), T('once')].join('\n\n'),
  };
}

/** Written by Teamwain and still open: by a bot (the token of the workflow) and with the mark at the very top, not a person's issue that only quotes it. */
const isOurOpen = (issue, mark) => issue.state === 'open' && issue.user?.type === 'Bot' && issue.body.startsWith(mark);

/** Opens the issue unless this month already has one (open or closed). From 100 % up the open one gets the text that holds now, once a month; a closed one stays as it is. @returns {Promise<boolean>} was it opened */
export async function openWarning(client, { now, ...o }) {
  const mark = warningMark(now);
  const known = (await client.paginate(`/issues?state=all&since=${encodeURIComponent(monthStartIso(now))}`)).filter((i) => !i.pull_request && String(i.body ?? '').includes(mark));
  if (!known.length) {
    await client.call('POST', '/issues', warningIssue({ now, ...o }));
    return true;
  }
  const ours = isOver(o) && !known.some((i) => i.body.includes(overMark(now))) && known.find((i) => isOurOpen(i, mark));
  if (ours) await client.call('PATCH', `/issues/${ours.number}`, warningIssue({ now, ...o }));
  return false;
}

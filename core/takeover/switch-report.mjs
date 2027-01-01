// core/takeover/switch-report.mjs — T94l (#967): `takeover switch` and `takeover back` in words for a person (locales/<lang>/takeover.json, `switch.*`): what happens now, how to go back, what cannot be taken back.
import { PART_SWITCHES } from '#core/config/takeover.mjs';
import { blockerTexts } from './approvals-report.mjs';
import { NEVER_TWICE } from './switch-find.mjs';
import { recordOf } from './switch.mjs';
import { wordsIn } from './wording.mjs';

const variablesUrl = (repo) => `https://github.com/${repo}/settings/variables/actions`;
const actionsUrl = (repo) => `https://github.com/${repo}/actions`;

function words(part, repo, lang) {
  const { T, section, clean } = wordsIn(lang);
  const S = (key, vars) => T(`switch.${key}`, vars);
  const all = (items) => items.map(clean).join(', ');
  const byHand = PART_SWITCHES[part] ? [S('returnHand', { name: PART_SWITCHES[part], url: variablesUrl(repo) })] : [S('handCheck', { url: actionsUrl(repo) })];
  return { T, S, section, clean, all, byHand };
}

function problemText({ code, items }, { T, S, clean, all }) {
  if (code === 'approvals') return S('approvals', { reasons: blockerTexts(items, T, clean).join(' · ') });
  return S(code, { items: code === 'notCompared' ? items.map((p) => T(`compare.partName.${p}`)).join(', ') : all(items) });
}

/** What an earlier switch had turned off and this one left off. */
const asleepLines = (asleep, part, { S, all }) => (asleep.length ? [S('asleep', { items: all(asleep), part })] : []);
/** Where things stand after a return that did not finish. */
function standLines(back, { part, repo, files = [], ran = [], kept = [], asleep = [] }, { S, all, byHand }) {
  if (!back) return [...(files.length ? [S('missing', { items: all(files) })] : []), ...byHand];
  return [
    ...(back.oursStillOn ? [S('oursStillOn', { name: PART_SWITCHES[part] ?? S(`part.${part}`), url: PART_SWITCHES[part] ? variablesUrl(repo) : actionsUrl(repo) })] : []),
    ...(back.taken ? [S('taken', { part })] : []),
    ...(back.broken ? [ran.length ? S('why', { detail: back.broken }) : S('nobody', { part, detail: back.broken })] : []),
    ...(back.busy.length ? [S(back.on.length ? 'lateBusy' : 'oursBusy', { items: all(back.busy), part })] : []),
    ...(back.missing.length ? [S('missing', { items: all(back.missing) })] : []),
    ...(back.gone.length ? [S('gone', { items: all(back.gone) })] : []),
    ...(kept.length ? [S('kept', { items: all(kept) })] : []),
    ...asleepLines(asleep, part, { S, all }),
    S('handCheck', { url: actionsUrl(repo) }),
  ];
}
/** The record could not be deleted: harmless, but a person should know why the variable is there. */
const recordLine = (back, part, { S, all }) => [...(back?.recordLeft ? [S('recordLeft', { name: recordOf(part) })] : []), ...(back?.gone.length ? [S('gone', { items: all(back.gone) })] : [])];
/** Everything is as before the switch. What of ours ran before runs on, so "Teamwain is switched off" would not be true. */
function undoneLines(back, { kept, asleep, part }, { S, all }) {
  if (kept.length || asleep.length) return bullets([...(back.on.length ? [S('backOnDone', { items: all(back.on) })] : []), ...(kept.length ? [S('kept', { items: all(kept) })] : []), ...asleepLines(asleep, part, { S, all })]);
  return [back.on.length ? S('undone', { items: all(back.on) }) : S('undoneNone')];
}
const bullets = (lines) => lines.map((l) => `- ${l}`);

function overLines(r, repo, w) {
  const { S, section, all } = w;
  if (r.state === 'refused') return [S('refused'), ...bullets(r.problems.map((p) => problemText(p, w))), '', S('elsewhere')];
  if (r.state === 'already') return [S('already'), S('elsewhere')];
  if (r.state === 'failed') {
    const { why, detail, busy, back, files, ran = [], kept = [], asleep = [] } = r.outcome;
    return [
      why === 'busy' ? S('failedOverBusy', { items: all(busy) }) : S('failedOver'), ...(detail ? bullets([S('why', { detail })]) : []),
      ...(back?.done ? [...undoneLines(back, { kept, asleep, part: r.part }, w), ...recordLine(back, r.part, w)] : [S('notUndone'), ...bullets(standLines(back, { part: r.part, repo, files, ran, kept, asleep }, w))]),
      ...(ran.length ? [] : [S('elsewhereBack')]), // a service the person stopped for the switch stands still now
    ];
  }
  const done = r.state === 'done';
  return [
    ...section(done ? 'switch.nowDone' : 'switch.now', [
      ...(r.off.length ? [S(done ? 'offDone' : 'off', { items: all(r.off) }), ...(done ? [] : [S('finish')])] : [S('offNone')]),
      S(done ? 'onDone' : 'on', { items: all(r.ours) }),
      ...(r.off.length && ['checks', 'merge'].includes(r.part) ? [S('requiredChecks')] : []),
      ...(r.part === 'merge' ? [S('autoMerge')] : []),
      S('elsewhere'),
      ...(r.confirmed ? [S('confirmed')] : []),
    ]),
    ...section('switch.return', [S('returnHow', { part: r.part }), ...w.byHand]),
    ...section('switch.cannot', [S(`cannot.${[...NEVER_TWICE, 'cleanup'].includes(r.part) ? r.part : 'other'}`)]),
    ...(done ? [] : ['', S('confirmOver')]),
  ];
}

function backLines(r, repo, w) {
  const { S, section, all } = w;
  if (r.state === 'refused') return [S('refused'), ...bullets(r.problems.map((p) => problemText(p, w)))];
  if (r.state === 'failed') return [S('failedBack'), ...bullets([...standLines(r.outcome, { part: r.part, repo }, w), S('elsewhereBack')])];
  const done = r.state === 'done';
  return [
    ...section(done ? 'switch.nowDone' : 'switch.now', [
      S(done ? 'backOffDone' : 'backOff', { items: r.ours.length ? all(r.ours) : S(`part.${r.part}`) }),
      ...(done ? [] : [S('backFinish')]),
      (done ? r.outcome.on : r.files).length ? S(done ? 'backOnDone' : 'backOn', { items: all(done ? r.outcome.on : r.files) }) : S('backUnknown'),
      S('elsewhereBack'),
      ...(r.deployStays ? [S('deployStays')] : []),
      ...(r.mergeStays ? [S('mergeStays')] : []),
      ...recordLine(r.outcome, r.part, w),
    ]),
    ...section('switch.cannot', [S(`cannot.${[...NEVER_TWICE, 'cleanup'].includes(r.part) ? r.part : 'other'}`)]),
    ...(done ? [] : ['', S('confirmBack')]),
  ];
}

/** @param {Awaited<ReturnType<typeof import('./switch-run.mjs').switchOver>> | Awaited<ReturnType<typeof import('./switch-run.mjs').switchBack>>} r @param {string} repo @returns {string[]} */
export function switchLines(r, repo, lang) {
  const w = words(r.part, repo, lang);
  const over = r.direction === 'switch';
  return [w.S(over ? 'titleOver' : 'titleBack', { part: w.S(`part.${r.part}`) }), ...(over ? overLines : backLines)(r, repo, w)];
}

/** Nothing could be read. For the way back the person gets to know how to stop Teamwain without us. */
export function switchErrorLines({ code, part, repo, why = '' }, lang) {
  const w = words(part, repo ?? '?', lang);
  return [w.S(`error.${code}`, { why }), ...(code === 'backByHand' && repo ? bullets(w.byHand) : [])];
}

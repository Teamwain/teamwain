// core/mobile/states.mjs: the states of a release of ONE platform and the allowed moves (T95c1, #912). Data and a pure function.
export const STATE = Object.freeze({
  waiting: 'ceka-na-schvaleni', building: 'stavi-se', draft: 'nahrano-jako-koncept', testers: 'u-testeru', toSubmit: 'ceka-na-odeslani', inReview: 'v-kontrole-obchodu',
  returned: 'vraceno', live: 'venku', failed: 'selhalo', unknown: 'nezname',
});
export const STATES = Object.freeze(Object.values(STATE));

/** From → to. `nezname` has no row: it is left only the way the state before it could be left (see `advance`). `venku` is the end; a new version is a new record. */
export const TRANSITIONS = Object.freeze({
  [STATE.waiting]: Object.freeze([STATE.building]),
  [STATE.building]: Object.freeze([STATE.draft, STATE.testers, STATE.failed, STATE.unknown]),
  [STATE.draft]: Object.freeze([STATE.testers]), // only after a person releases the draft in the store
  [STATE.testers]: Object.freeze([STATE.toSubmit]),
  [STATE.toSubmit]: Object.freeze([STATE.inReview]),
  [STATE.inReview]: Object.freeze([STATE.returned, STATE.live, STATE.unknown]),
  [STATE.returned]: Object.freeze([STATE.toSubmit, STATE.waiting]), // the same build again, or a new one (which needs a new approval)
  [STATE.failed]: Object.freeze([STATE.waiting]), // a new build costs money: approval first
  [STATE.live]: Object.freeze([]),
});

/**
 * Moves a record to another state; a move outside the table throws. Staying in the same state is not a move (a repeated reading is fine).
 * `before` remembers where a record was when it became unknown, so that `nezname` is never a way around the approval or the tap of a person.
 * Duty of the caller (#902): after a person released a draft in the store, the same green check still reads as `nahrano-jako-koncept`, and that move from `u-testeru` throws.
 * So once a record is past the build, do not pass a repeated reading of the build check here.
 * @param {{ state: string, before?: string }} record @returns {{ state: string, before?: string }}
 */
export function advance(record, to) {
  const { state, before } = record ?? {};
  if (!STATES.includes(state) || !STATES.includes(to)) throw new Error(`unknown release state: ${state} -> ${to}`);
  if (state === to) return record;
  const from = state === STATE.unknown ? before : state;
  const allowed = TRANSITIONS[from]?.includes(to) || (state === STATE.unknown && to === before && TRANSITIONS[from]?.includes(STATE.unknown));
  if (!allowed) throw new Error(`release move not allowed: ${state} -> ${to}`);
  return to === STATE.unknown ? { state: to, before: state } : { state: to };
}

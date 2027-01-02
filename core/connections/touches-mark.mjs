// core/connections/touches-mark.mjs — CH29, S2: the comment under a step whose header was corrected (touches.mjs writes it), and what it means for the start (start.mjs). On its own, so that `claim` does not load the whole office.
import { isActor } from '#core/approval/recenzent-code.mjs';
import { startsWithMark } from '#core/protocol/tokens.mjs';

export const TOUCHES_MARK = '<!-- teamwain-touches v1 -->';

/** When the header of this step was last corrected (ms), 0 = never: only our comment under a trusted account counts. It is written BEFORE the text changes, so a run that ends in between leaves no step that starts on the old "yes". */
export const correctedAt = (comments, actors) => Math.max(0, ...(comments ?? []).filter((c) => isActor(c?.user?.login, actors) && startsWithMark(String(c.body ?? ''), TOUCHES_MARK)).map((c) => Date.parse(c.created_at) || Infinity));

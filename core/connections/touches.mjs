// core/connections/touches.mjs — CH29: held steps whose header names whole folders. The hourly task corrects the header by the command `touches` (bin/connections.mjs) and the person confirms the step again by the button of the setup wizard; nothing starts without that.
import { isActor } from '#core/approval/recenzent-code.mjs';
import { ideaSourceOf } from '#core/dispatch/dispatch-zadavatel.mjs';
import { labelsOf } from '#core/dispatch/work-shared.mjs';
import { t } from '#core/i18n/index.mjs';
import { conversionFiles, isConversion } from '#core/office/touches.mjs';
import { correctedTouches } from '#core/queue/control-touches.mjs';
import { parseMeta } from '#core/queue/prompt-issue.mjs';
import { TOUCHES_MARK } from './touches-mark.mjs';
import { WIZARD_URL, answerLink } from './wizard-app.mjs';

export { TOUCHES_MARK };

/** `ideas` = the source ideas by number (only those that could be read). @returns {{ number: number, touches: string, comment: string }[]} the open steps made from an idea that nobody works on and `claim` would refuse for ever */
export function heldTouches(issues, { wq, project, protectedPaths, repoFiles, queued, lang, ideas = new Map() }) {
  const actors = project.trust?.actors ?? [], trusted = (idea) => (isActor(idea?.user?.login, actors) ? idea : null);
  const { navrh, pripraveno, ...begun } = wq.labels.state, waits = [navrh, pripraveno, queued];
  return issues.filter((i) => {
    const on = labelsOf(i);
    return !i.pull_request && i.state === 'open' && ideaSourceOf(i.body) > 0 && isActor(i.user?.login, actors) && on.some((l) => waits.includes(l)) && !Object.values(begun).some((l) => on.includes(l));
  }).flatMap((i) => {
    const fixed = correctedTouches(i.body, { wq, protectedPaths, repoFiles, more: (body) => (isConversion(body, trusted(ideas.get(ideaSourceOf(body))), parseMeta(body, wq).meta.touches) ? conversionFiles(repoFiles, protectedPaths) : []) });
    if (!fixed) return [];
    const link = project.ai?.mode === 'chat-task' ? answerLink(i, project) || WIZARD_URL : '';
    return [{ number: i.number, touches: fixed.line, comment: `${TOUCHES_MARK}\n${t(link ? 'connections.touches.wizard' : 'connections.touches.wait', { link, count: fixed.line.split(',').length }, lang)}` }];
  });
}

// core/doctor/checks-deploy-names.mjs — T94n (#969): do the names set for the deploy workflows (`names.*` of the release-train data) match the files of the project? Pure: `(facts) => Finding[]`.
// Only names other than the defaults are checked, so a project that never set one gets no new finding.
import { DEPLOY_FILE_KEYS, installedName, renamedDeployFiles, trainNames } from '#core/train/names.mjs';
import { COMMAND_WORKFLOWS, FIREBASE_WORKFLOWS } from '#core/init/workflows.mjs';
import { FUNCTIONS_DEPLOY } from './checks-deploy.mjs';
import { error, warn } from './finding.mjs';
import { trOf } from './msg.mjs';

const INSTALLED_WITH = { firebase: FIREBASE_WORKFLOWS, command: COMMAND_WORKFLOWS };
/** The workflow the window starts (`deploy.workflow`). */
const WINDOW_STARTS = [FUNCTIONS_DEPLOY, ...COMMAND_WORKFLOWS];

/** Is the text the caller made from this template (it calls its library workflow outside a comment)? */
const isCallerOf = (text, template) => String(text).split('\n').some((l) => /^\s*uses:/.test(l) && l.includes(`/teamwain-lib-${template}@`));

export function checkDeployNames(facts) {
  const { config, releaseTrain, workflows, errors } = facts;
  const tn = trainNames(releaseTrain);
  if (!tn.ok || errors?.workflows) return []; // unusable names: `templates-drift` says which one
  const t = trOf(facts);
  const used = INSTALLED_WITH[config.adapters?.deploy] ?? [];
  return renamedDeployFiles(tn.names).filter(([template]) => used.includes(template)).flatMap(([template, file]) => {
    const vars = { key: `names.${DEPLOY_FILE_KEYS[template]}`, file, template };
    const out = [];
    if (!Object.hasOwn(workflows, file)) out.push(error('deploy-names', t('doctor.deployNames.missing', vars)));
    else if (!isCallerOf(workflows[file], template)) out.push(error('deploy-names', t('doctor.deployNames.foreign', vars)));
    if (isCallerOf(workflows[template], template)) out.push(warn('deploy-names', t('doctor.deployNames.twice', vars)));
    const starts = installedName(tn.names, releaseTrain?.deploy?.workflow);
    if (WINDOW_STARTS.includes(template) && starts !== undefined && starts !== file) out.push(warn('deploy-names', t('doctor.deployNames.reference', { ...vars, workflow: starts })));
    return out;
  });
}

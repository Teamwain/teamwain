// core/doctor/checks-addons.mjs — `addons` check (T87a, issue #810): says why a listed add-on does not run. Only warnings: an add-on never stops a project.
import { ADDONS, findAddon } from '#core/addons/catalog.mjs';
import { addonProblems } from '#core/addons/gate.mjs';
import { warn } from './finding.mjs';
import { trOf } from './msg.mjs';

const ID = 'addons';
/** Problem kind of the gate -> message key. */
const MESSAGE = { section: 'doctor.addons.section', unknown: 'doctor.addons.unknown', value: 'doctor.addons.value', planned: 'doctor.addons.planned' };

export function checkAddons(facts) {
  const t = trOf(facts);
  return addonProblems(facts.config).map(({ kind, id }) => {
    const known = findAddon(id);
    return warn(ID, t(MESSAGE[kind], {
      id: JSON.stringify(String(id).slice(0, 40)),
      name: known ? t(known.titleKey) : '',
      known: ADDONS.map((a) => a.id).join(', '),
    }));
  });
}

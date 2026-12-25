// core/config/takeover.mjs — T94j (#965): the state of a taken-over project and the parts a person switched on. The one source for `sync`, `setup`, the update, `doctor` and the captain.
// A project that has the section `takeover` keeps its own automation; Teamwain may touch only what `takeover.parts` names. No list = nothing is on. Without the section nothing changes for anybody.

/** The parts in the order they are handed over. `reports` only reads and tells; `issues` also opens and comments issues; `cleanup` changes branches, labels and pull requests. Which file belongs to which part: core/init/takeover-parts.mjs. `takeover.compare` is a switch of its own: comparing only reads. */
export const TAKEOVER_PARTS = Object.freeze(['checks', 'reports', 'issues', 'updates', 'cleanup', 'dispatch', 'merge', 'deploy']);

/** The repository variable that switches merging and deploying on (exactly `true`) in a project that was not taken over. */
export const CAPTAIN_VARIABLE = 'RELEASE_TRAIN_ENABLED';
/** Its replacement in a taken-over project, one per part: the automation the project had before may use CAPTAIN_VARIABLE too, and one switch must never start both. */
export const PART_SWITCHES = Object.freeze({ cleanup: 'TEAMWAIN_CLEANUP_ENABLED', merge: 'TEAMWAIN_MERGE_ENABLED', deploy: 'TEAMWAIN_DEPLOY_ENABLED' });

/** The section alone decides, whatever is in it: a forgotten list then means "nothing", never "everything". */
export const isTakenOver = (config) => config?.takeover !== undefined;
/** May Teamwain install and advise this part? Always yes in a project that was not taken over. */
export const partIsOn = (config, part) => !isTakenOver(config) || (config.takeover?.parts ?? []).includes(part);
/** The switch a live run of `part` (`merge` | `deploy`) waits for. */
export const switchOf = (config, part) => (isTakenOver(config) ? PART_SWITCHES[part] : CAPTAIN_VARIABLE);

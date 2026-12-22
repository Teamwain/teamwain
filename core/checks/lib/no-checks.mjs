// T25-0 (#798): the placeholder check of a project without tests. One source for the script that prints it (core/init/node-project.mjs)
// and for the runner, which must not show such a check as passed (core/checks/run.mjs).
export const NO_CHECKS_MESSAGE = 'no checks yet: TESTS ARE NOT THERE YET, nothing was tested';

/** What projects installed before T25-0 have in their package.json; `sync` never rewrites it, so the runner must know it too. */
const OLD_MESSAGE = 'no checks yet';

/** `true` when a line of the output IS the message (also as a GitHub warning). The command echoed by npm only quotes it, so it does not match. */
export const isPlaceholderOutput = (out) => String(out).split('\n').some((l) => [NO_CHECKS_MESSAGE, OLD_MESSAGE].includes(l.trim().replace(/^::warning::/, '')));

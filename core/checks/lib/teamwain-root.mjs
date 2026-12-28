// Reserved check placeholder {TEAMWAIN} (T12a2, issue #300): the root of the teamwain code of the RUNNING process.
// In `check:full --gate` that process is the trusted copy (actions/gate-run), so a PR cannot swap the tool a check points at.
// On a developer machine it is the installed teamwain directory. It is never a sibling and never comes from the project's data.
import { fileURLToPath } from 'node:url';

export const TEAMWAIN_PLACEHOLDER = 'TEAMWAIN';
/** Root of the teamwain code (core/checks/lib -> three levels up). */
export const teamwainRoot = () => fileURLToPath(new URL('../../../', import.meta.url)).replace(/[\\/]$/, '');
/** Placeholder map for `substitute`: project siblings plus the reserved entry (the reserved one always wins). */
export const withTeamwain = (siblings = {}) => ({ ...siblings, [TEAMWAIN_PLACEHOLDER]: teamwainRoot() });

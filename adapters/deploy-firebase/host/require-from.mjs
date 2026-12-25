// Module lookup rooted at a project directory (used to find the project's own `typescript`). Lives in host/ because lib/ never loads modules.
import { createRequire } from 'node:module';
import { join } from 'node:path';

export const requireFrom = (dir) => createRequire(join(dir, 'noop.js'));

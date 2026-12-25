// T96a (#937): the sample code of a block as a module. It is taken out of BLOCK.md, so a change of the recipe that breaks it fails in the tests.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const BLOCKS = join(import.meta.dirname, '..', '..', '..', 'templates', 'blocks');
/** The module made of every ```js part of the given blocks: a block that uses names of another one is loaded together with it. */
export const loadBlock = (...ids) => {
  const code = ids.flatMap((id) => [...readFileSync(join(BLOCKS, id, 'BLOCK.md'), 'utf8').matchAll(/^```js\n([\s\S]*?)^```$/gm)].map((m) => m[1])).join('\n');
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
};
export const bytes = (s) => new TextEncoder().encode(s);

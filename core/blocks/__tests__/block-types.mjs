// T96k (#1007): are the `.d.ts` files of a block right? They pass the typecheck of the starter app and name exactly what the code has.
import { mkdtempSync, cpSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const STARTER = join(import.meta.dirname, '..', '..', '..', 'templates', 'starter-app', 'web', 'tsconfig.json');

/**
 * @param {string} dir the folder `files/` of the block
 * @param {Record<string, Record<string, object>>} modules per module: a type (or a constant) and a real value whose keys it must have
 * @returns {Promise<string[]>} what is wrong
 */
export async function typeProblems(dir, modules) {
  const work = mkdtempSync(join(tmpdir(), 't96k-types-'));
  try {
    cpSync(dir, work, { recursive: true });
    const names = Object.keys(modules);
    const app = join(work, 'app.ts');
    writeFileSync(app, names.map((name, i) => `import * as m${i} from './${name}.js';\nexport { m${i} };`).join('\n'));
    const { options } = ts.convertCompilerOptionsFromJson(JSON.parse(readFileSync(STARTER, 'utf8')).compilerOptions, work);
    const program = ts.createProgram([app, ...names.map((name) => join(work, `${name}.d.ts`))], { ...options, skipLibCheck: false, types: [] });
    const problems = ts.getPreEmitDiagnostics(program).map((d) => ts.flattenDiagnosticMessageText(d.messageText, ' '));
    const checker = program.getTypeChecker();
    for (const name of names) {
      const symbol = checker.getSymbolAtLocation(program.getSourceFile(join(work, `${name}.d.ts`)));
      const exported = symbol ? checker.getExportsOfModule(symbol) : [];
      const same = (what, typed, real) => { if (typed.sort().join() !== real.sort().join()) problems.push(`${name}: ${what}: types ${typed}, code ${real}`); };
      same('exports', exported.filter((s) => s.flags & ts.SymbolFlags.Value).map((s) => s.name), Object.keys(await import(pathToFileURL(join(dir, `${name}.js`)).href)));
      for (const [what, value] of Object.entries(modules[name])) {
        const found = exported.find((s) => s.name === what);
        const type = found && (found.flags & ts.SymbolFlags.Value ? checker.getTypeOfSymbol(found) : checker.getDeclaredTypeOfSymbol(found));
        same(what, type ? checker.getPropertiesOfType(type).map((p) => p.name) : [], Object.keys(value));
      }
    }
    return problems;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

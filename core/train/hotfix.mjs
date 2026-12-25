// Ported from <upstream> scripts/release/lib/hotfix.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md): the hotfix checks as a function (the CLI cli/hotfix-check.mjs only reads inputs and prints errors).
// Same checks as the window. Port generalisation: the registry = the inventory of the `deploy` adapter; what the core cannot know (runtime account, build account of a unit) is the adapter's `unitProblems`.

/**
 * @param adapter       deploy adapter (inventory, unitProblems)
 * @param names         cleaned list of names from `only`
 * @param reason        hotfix reason
 * @param maxFunctions  cfg.deploy.hotfixMaxFunctions
 * @param ctx           adapter context ({ root, config })
 * @returns string[] problems (empty = approved)
 */
export async function hotfixProblems({ adapter, names, reason, maxFunctions, ctx = {} }) {
  const problems = [];
  if (!names.length) problems.push('`only` je povinné — hotfix nikdy nenasazuje „vše z plánu“.');
  if (names.length > maxFunctions) problems.push(`nejvýš ${maxFunctions} funkcí v hotfixu (zadáno ${names.length}); víc patří do okna.`);
  if (new Set(names).size !== names.length) problems.push('seznam obsahuje duplicity.');
  if (reason.split(/\s+/).filter(Boolean).length < 3) problems.push('důvod (produkce rozbitá / bezpečnost) musí mít aspoň 3 slova.');
  let units = null;
  try { units = await adapter.inventory(ctx); } catch (err) { problems.push(`evidence funkcí nejde přečíst (${String(err?.message ?? err).slice(0, 120)}) — hotfix se zastavuje (fail closed).`); }
  const reg = new Map((units ?? []).map((f) => [f.name, f]));
  const checked = [];
  for (const n of names) {
    if (!/^[A-Za-z0-9_]+$/.test(n)) { problems.push(`${n}: neplatné jméno funkce`); continue; }
    if (units === null) continue;
    const f = reg.get(n);
    if (!f) { problems.push(`${n}: není v evidenci funkcí`); continue; }
    if (f.class === 'frozen') { problems.push(`${n}: zamčená funkce (frozen) — rozhodne člověk`); continue; }
    checked.push(n);
  }
  if (units !== null) {
    try { problems.push(...await adapter.unitProblems({ names: checked, ctx })); } catch (err) { problems.push(`kontrola jednotek adaptérem selhala (${String(err?.message ?? err).slice(0, 120)}) — hotfix se zastavuje (fail closed).`); }
  }
  return problems;
}

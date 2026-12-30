// Ported from <upstream> scripts/findings/../lib/cleanGitEnv.mjs @ 8de3c4039e59f2457559709d3d91b41a889656c7 (UPSTREAM.md)
// scripts/lib/cleanGitEnv.mjs — prostředí pro podprocesy `git` bez proměnných GIT_*.
//
// POUCENI(#1645): podproces `git` nad dočasným repem/worktree dostane `env: cleanGitEnv()` — pre-push exportuje
// GIT_DIR/GIT_WORK_TREE a test by zapsal do SKUTEČNÉHO repa; po pushi z worktree ověř `core.worktree` (prázdné)
// a `core.bare` (false). Hlídá: gitenv.test.mjs, clean-env-pouceni.test.mjs. (původně záludnost 62)
//
// PROČ (29. 9. 2026): git hooky (pre-push) a některé nástroje exportují GIT_DIR,
// GIT_WORK_TREE, GIT_INDEX_FILE… Podproces `git init` / `git commit` / `git worktree add`, který
// je zdědí, nepracuje v adresáři z `cwd`, ale ve SKUTEČNÉM repu: přepíše `core.bare` /
// `core.worktree` v .git/config a vyrobí cizí commit. Test nebo skript, který pouští `git`
// nad dočasným repem, proto musí předat `env: cleanGitEnv()`.

/** Kopie `env` bez všech klíčů začínajících `GIT_` (bez ohledu na velikost písmen — Windows). */
export function cleanGitEnv(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => !/^GIT_/i.test(k)));
}

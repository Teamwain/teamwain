// core/init/agents-md.mjs — the `AGENTS.md` output of `agent: agents-md | both` (config): the rendered rules and routines in ONE file for AI agents that read AGENTS.md
// instead of `.claude/**`. Same renderer and the same templates as the `.claude` output; only the shape differs. Pure: text in, text out.
export const AGENTS_FILE = 'AGENTS.md';

const HEADER = [
  '# AGENTS.md — pravidla a postupy Teamwain',
  '',
  '> Soubor vytváří `teamwain init` / `teamwain sync` z šablon (volba `agent` v `teamwain.config.json`). **Neupravuj ho ručně** — změna patří do šablon nebo do configu, ruční úprava se při `sync` jen ohlásí jako konflikt.',
  '> Postupy (routines) jsou psané pro agenta s přístupem k repu a příkazové řádce; cesty typu `.claude/…` v nich jsou odkazy na stejný obsah, který je níže v tomto souboru.',
].join('\n');

/** Front matter (`---` … `---`) at the very start, removed: `paths:` of a rule is a Claude Code feature and means nothing here. */
export const stripFrontMatter = (text) => String(text).replace(/^---\n[\s\S]*?\n---\n/, '');

/**
 * @param {{ kind: 'rule'|'routine', name: string, text: string }[]} entries rendered templates, in the order they should appear
 * @returns {string} the file (rules first, then routines; a divider and a source line before each, one trailing newline)
 */
export function agentsMd(entries) {
  const part = (title, list) => (list.length ? [`## ${title}`, ...list.flatMap((e) => ['', `<!-- zdroj: ${e.kind}/${e.name} -->`, stripFrontMatter(e.text).trim()])].join('\n') : '');
  const rules = entries.filter((e) => e.kind === 'rule');
  const routines = entries.filter((e) => e.kind === 'routine');
  return `${[HEADER, part('Pravidla (rules)', rules), part('Postupy (routines)', routines)].filter(Boolean).join('\n\n')}\n`;
}

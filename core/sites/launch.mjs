// core/sites/launch.mjs — T104b (#1233): `trust.sites` as the own settings of the AIs that run on our runner, put together when a session starts. PURE.
// Codex: `permissions.<name>.network.domains`, held by `features.network_proxy`. Gemini CLI: a policy for `web_fetch`. OpenCode has no such list (gap G12 in docs/rozhodnuti/T59-parita-poskytovatelu.md).
// The functions are also written into teamwain-lib-agent-session.yml (workflow-block.mjs), so they use only each other, `siteOf` and SITES_MAX.
import { SITES_MAX, siteOf } from './sites.mjs';

/** The websites of the project, each exactly as `siteOf` writes it. Anything else stops the session: a list that is not understood must never mean "everything". Not set = none. */
export function checkedSites(sites = []) {
  if (!Array.isArray(sites) || sites.length > SITES_MAX) throw new Error('trust.sites');
  for (const s of sites) if (typeof s !== 'string' || siteOf(s).site !== s) throw new Error('trust.sites');
  return [...new Set(sites)];
}

/** Codex: what is added inside `permissions.teamwain={…}`. `*.example.com` means the same there as here. No website = nothing, its commands stay without a network. */
export function codexNetwork(sites) {
  const list = checkedSites(sites);
  return list.length ? `,network={enabled=true,domains={${list.map((s) => `${JSON.stringify(s)}="allow"`).join(',')}}}` : '';
}

/** Gemini CLI: a policy file, '' without a website. `web_fetch` takes a free text with addresses in it, so the WHOLE text has to fit: ONE whole address of a checked website and plain words around it,
 *  nothing else that looks like an address (`evil.com`, `a.cz@evil.com`, `a.cz:8080`). RE2: no lookahead; \x00 stands around every argument. Of the rules that fit, the one with the highest priority wins.
 *  The program (0.74.1, `compileArgsPattern`) drops a rule whose pattern has a group followed by `*`, `+`, `?` or `{`, is longer than 2,048 characters or takes more than 2,000 steps. So no group is repeated here: "maybe" is `(?:x|)`, more sentences are written out. */
export function geminiPolicy(sites) {
  const list = checkedSites(sites);
  if (!list.length) return '';
  const gap = '(?: |\\\\[nrt])', words = '[^\\x00./:\u3002\uff0e\uff61\u2024\ufe52\uff1a\uff0f]*'; // the last ones only look like a dot, a colon or a slash, and some programs read them so
  const text = words + `(?:(?:e[.]g|i[.]e|)[.:]+(?: |\\\\[nrt"])${words}|)`.repeat(6); // up to seven sentences
  const allow = (hosts) => `\\x00"prompt":"(?:${text}[.:]*${gap}|)https?://(?:${hosts.join('|')})[.]?(?:[/?#][!#-9;-\\[\\]-~\u00c0-\u024f]*|)(?:${gap}${text}[.:]*|)"\\x00`;
  const groups = [[]];
  for (const s of list) {
    const host = s.replaceAll('.', '[.]').replace(/^\*/, '[a-z0-9.-]*[a-z0-9-]');
    if (groups.at(-1).length && allow([...groups.at(-1), host]).length > 1900) groups.push([]); // a long list is cut into more rules
    groups.at(-1).push(host);
  }
  const rule = (args, decision, priority) => `[[rule]]\ntoolName = "web_fetch"\n${args ? `argsPattern = '${args}'\n` : ''}decision = "${decision}"\npriority = ${priority}\n`;
  const refuse = 'denyMessage = "Only the websites in trust.sites can be read. Write one whole address (https://...) with the name of the website in lower case, with spaces and without quotes around it and without a colon in its path (write %3A), in a few plain sentences without other addresses, names of websites, slashes or decimal points. Ask about each address separately."\n';
  return [
    `${rule('\\x00"url":', 'deny', 903)}${refuse}`, // a second way in (an experiment of the program), not described in its documentation
    ...groups.map((g) => rule(allow(g), 'allow', 902)),
    `${rule('', 'deny', 901)}${refuse}`,
  ].join('\n');
}

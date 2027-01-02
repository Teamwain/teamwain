// core/ui/extras.mjs — the parts of `status.json` for the secret composer, the Help button, the cost card (T10f, #260) and the Undo link (T12b, #266).
// PUBLIC document (GitHub Pages): only NAMES of variables (ROUTINE_<ROLE>_ID / _TOKEN) and plain https links; never an id or a token.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadProjectFile } from '#core/config/index.mjs';
import { HELP_LABEL } from '#core/human/constants.mjs';
import { ACTIONS_SECRETS, ROLE_RE, envNamesOf, rolesOf } from '#core/setup/routines.mjs';
import { defaultRef } from '#core/init/init.mjs';
import { TEAMWAIN_ROOT } from '#core/init/plan.mjs';
import { httpsUrl } from './status.mjs';

/** Issue form "Pomoc / Help" (T10g2, #264) as installed into a project. */
export const HELP_FORM_FILE = '.github/ISSUE_TEMPLATE/help.yml';
export const HELP_FORM_NAME = 'help.yml';
export const HELP_TITLE = 'Pomoc / Help: ';
/** Official pages about prices (no price is written into the page: prices change, the pages do not). */
export const COST_LINKS = Object.freeze({ github: 'https://github.com/pricing', claude: 'https://claude.com/pricing' });
export const MAX_ROLES = 12;
/** The caller workflow of "Undo the last change" (T12b, #266) as `init` installs it. */
export const UNDO_FILE = '.github/workflows/undo.yml';
export const UNDO_NAME = 'undo.yml';
/** T14l (#341): the card "Don't know what to build?" links ONLY to the advisor prompt in the repository of the factory at the ref of the installation; the link never comes from a form or from the advisor's text. */
// The name comes from `repository` of the package.json of the factory (one source; the coupling gate keeps owner names out of core/).
export const ADVISOR_REPO = /github\.com[/:]([^/]+\/[^/]+?)(?:\.git)?$/.exec(JSON.parse(readFileSync(join(TEAMWAIN_ROOT, 'package.json'), 'utf8')).repository?.url ?? '')?.[1] ?? '';
const ADVISOR_URL_RE = new RegExp(`^https://github\\.com/${ADVISOR_REPO}/blob/[A-Za-z0-9._-]{1,64}/templates/advisor/prompt\\.(en|cs|de)\\.md$`);
/** True for the address of the advisor prompt in the repository of the factory (the one link the dashboard may offer for "ask"). */
export const isAdvisorUrl = (u) => typeof u === 'string' && ADVISOR_URL_RE.test(u) && httpsUrl(u) !== null;
const NAME_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
const only = (obj, keys) => (obj && typeof obj === 'object' && !Array.isArray(obj) ? Object.keys(obj).filter((k) => !keys.includes(k)).map((k) => `unknown field ${k}`) : ['not an object']);

/** Address of the Help form of the repository when the project has it, else of a new issue with the title already filled in. */
export function helpUrl(repo, root) {
  const base = `https://github.com/${repo}/issues/new`;
  return existsSync(join(root, HELP_FORM_FILE)) ? `${base}?template=${HELP_FORM_NAME}` : `${base}?title=${encodeURIComponent(HELP_TITLE)}&labels=${encodeURIComponent(HELP_LABEL)}`;
}

/** `{ name, url, roles: [{ role, idName, tokenName }] }` for the ENABLED roles, or null (no Routines, no roles, unreadable data). Names only. */
export function secretsOf({ profile, root, repo }) {
  if (profile.sessions !== 'claude-routines') return null;
  let roles = [];
  try { roles = rolesOf(loadProjectFile('dispatch', root)).slice(0, MAX_ROLES); } catch { /* no dispatch data: nothing to compose */ }
  if (!roles.length) return null;
  const page = profile.beginner === true ? 'settings/secrets/actions' : 'settings/environments';
  return { name: ACTIONS_SECRETS.env, url: `https://github.com/${repo}/${page}`, roles: roles.map((role) => { const n = envNamesOf(role); return { role, idName: n.id, tokenName: n.token }; }) };
}

/** The run page of the undo workflow when the project has it (GitHub UI: Run workflow), else null. A link only: no token and no request from the dashboard. */
export const undoOf = ({ repo, root }) => (existsSync(join(root, UNDO_FILE)) ? { url: `https://github.com/${repo}/actions/workflows/${UNDO_NAME}` } : null);

/** `{ url }` of the advisor prompt when the person has not told the factory what they build (no `app` section, or `app.undecided`), else null. @param {{ config: object, lang: string, ref?: string }} o */
export function advisorOf({ config, lang, ref = defaultRef() }) {
  const unknown = ADVISOR_REPO !== '' && (!config?.app || config.app.undecided === true);
  return unknown ? { url: `https://github.com/${ADVISOR_REPO}/blob/${ref}/templates/advisor/prompt.${lang}.md` } : null;
}

/** The added parts of the document. */
export const buildExtras = ({ profile, root, repo, config, lang }) => ({ secrets: secretsOf({ profile, root, repo }), help: { url: helpUrl(repo, root) }, costs: { ...COST_LINKS }, undo: undoOf({ repo, root }), advisor: advisorOf({ config, lang }) });

/** Problems of the added parts (`secrets` may be null; the others are required). @returns {string[]} */
export function extrasProblems(s) {
  const out = [];
  const sec = s.secrets;
  if (sec !== null) {
    out.push(...only(sec, ['name', 'url', 'roles']));
    if (!NAME_RE.test(sec?.name ?? '')) out.push('secrets.name: bad variable name');
    if (httpsUrl(sec?.url) === null) out.push('secrets.url: https URL');
    if (!Array.isArray(sec?.roles) || sec.roles.length < 1 || sec.roles.length > MAX_ROLES) out.push(`secrets.roles: 1 to ${MAX_ROLES} roles`);
    (Array.isArray(sec?.roles) ? sec.roles : []).forEach((r, n) => {
      out.push(...only(r, ['role', 'idName', 'tokenName']).map((p) => `secrets.roles[${n}]: ${p}`));
      if (!ROLE_RE.test(r?.role ?? '')) out.push(`secrets.roles[${n}].role: bad role name`);
      if (!NAME_RE.test(r?.idName ?? '') || !NAME_RE.test(r?.tokenName ?? '')) out.push(`secrets.roles[${n}]: bad variable name`);
    });
  }
  out.push(...only(s.help, ['url']));
  if (httpsUrl(s.help?.url) === null) out.push('help.url: https URL');
  if ('undo' in s && s.undo !== null) { // T12b: optional, an older document without it stays valid
    out.push(...only(s.undo, ['url']));
    if (httpsUrl(s.undo?.url) === null) out.push('undo.url: https URL');
  }
  if ('advisor' in s && s.advisor !== null) { // T14l: optional, an older document without it stays valid
    out.push(...only(s.advisor, ['url']));
    if (!isAdvisorUrl(s.advisor?.url)) out.push('advisor.url: only the advisor prompt in the repository of the factory');
  }
  out.push(...only(s.costs, Object.keys(COST_LINKS)));
  for (const k of Object.keys(COST_LINKS)) if (httpsUrl(s.costs?.[k]) === null) out.push(`costs.${k}: https URL`);
  return out;
}

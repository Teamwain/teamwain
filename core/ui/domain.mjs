// core/ui/domain.mjs — the card "Custom domain" of the dashboard (T18c, #358): the `domain` part of `status.json`. PUBLIC document: the name of the domain is the public address of the site anyway,
// the state is one word (DOMAIN_STATES), the only other link is the settings page of the repository. DNS comes through an injected resolver and the Pages settings through the (read-only) `api` of the
// status builder; without a resolver the state is the honest `unknown`, never a pass. A project without a domain gets NO `domain` key at all (its document stays as it was).
import { DOMAIN_STATES, domainProblem, inspectDomain } from '#adapters/deploy-pages/lib/domain.mjs';
import { OPTIONS_KEY } from '#adapters/deploy-pages/lib/options.mjs';
import { httpsUrl } from './status.mjs';

const only = (obj, keys) => (obj && typeof obj === 'object' && !Array.isArray(obj) ? Object.keys(obj).filter((k) => !keys.includes(k)).map((k) => `unknown field ${k}`) : ['not an object']);
export const settingsPagesUrl = (repo) => `https://github.com/${repo}/settings/pages`;

/** The configured, valid domain of a project on the `pages` adapter, else `null`. */
export const domainOf = (config) => {
  const d = config?.adapters?.deploy === 'pages' ? config.adapterOptions?.[OPTIONS_KEY]?.domain : undefined;
  return typeof d === 'string' && domainProblem(d) === null ? d : null;
};

/** `{ name, state, url, settingsUrl }` or `null` (no domain). Never throws: a failed look is `unknown`. @param {{ config: object, repo: string, api?: Function, resolver?: object|null }} o */
export async function buildDomain({ config, repo, api, resolver = null }) {
  const name = domainOf(config);
  if (!name) return null;
  const gh = api ? { call: (m, p) => api(m, p) } : null; // inspectDomain only ever sends GET (tested)
  let state = 'unknown';
  try { state = (await inspectDomain({ domain: name, repo, resolver, gh })).state; } catch { /* a failed look is "unknown" */ }
  return { name, state, url: `https://${name}/`, settingsUrl: settingsPagesUrl(repo) };
}

/** Problems of the optional `domain` part (an older document without it stays valid). @returns {string[]} */
export function domainProblems(s) {
  if (!('domain' in s) || s.domain === null) return [];
  const d = s.domain;
  const out = only(d, ['name', 'state', 'url', 'settingsUrl']).map((p) => `domain: ${p}`);
  if (typeof d?.name !== 'string' || domainProblem(d.name) !== null) out.push('domain.name: a plain domain name');
  if (!DOMAIN_STATES.includes(d?.state)) out.push(`domain.state: one of ${DOMAIN_STATES.join('|')}`);
  if (httpsUrl(d?.url) === null || d?.url !== `https://${d?.name}/`) out.push('domain.url: the https address of the domain');
  if (httpsUrl(d?.settingsUrl) === null || !/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/settings\/pages$/.test(d?.settingsUrl ?? '')) out.push('domain.settingsUrl: the settings page of the repository');
  return out;
}

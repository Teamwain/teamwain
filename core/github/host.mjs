// core/github/host.mjs — T141 (#1297): the ONE place of the addresses of GitHub. `github.com` is the default; a company with its own address has `<name>.ghe.com`.
// A credential goes to these addresses, so any other host is refused (a wrong value could send the sign-in to a stranger). No imports: the config loader uses this file.
// NOT-WIRED(#514): the functions that send a credential take `host`, but nobody passes it yet; `project.host` other than github.com is refused until COMPANY_HOST_READY.

export const DEFAULT_HOST = 'github.com';
/** One DNS label before `.ghe.com`, lower case; no port, no path, no user, no second label. */
const COMPANY_HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.ghe\.com$/;
/** Names of the services under a company address (`api.<name>.ghe.com`), never the name of a company. */
const SERVICE_HOSTS = ['api.ghe.com', 'uploads.ghe.com'];
/** May a project use a company address? Only when the list `left` of scripts/coupling/github-host.json (development repo) is empty (a test there holds the two together). */
export const COMPANY_HOST_READY = false;

export const isGithubHost = (host) => typeof host === 'string' && (host === DEFAULT_HOST || (COMPANY_HOST.test(host) && !SERVICE_HOSTS.includes(host)));

/**
 * Addresses of one GitHub, without a trailing slash; throws on a host that is not allowed (the value is not repeated, it could be a secret).
 * @returns {{ host: string, web: string, api: string, uploads: string, login: string }} `login` = the start of the sign-in addresses (OAuth, device code)
 */
export function githubAddresses(host = DEFAULT_HOST) {
  if (!isGithubHost(host)) throw new Error(`the address of GitHub may only be ${DEFAULT_HOST} or <name>.ghe.com`);
  const web = `https://${host}`;
  return Object.freeze({ host, web, api: `https://api.${host}`, uploads: `https://uploads.${host}`, login: `${web}/login` });
}

/** Address of the git repository `owner/name`. */
export const gitRemote = (repo, host) => `${githubAddresses(host).web}/${repo}.git`;
/** Name of the git setting that holds the sign-in header for this GitHub only. */
export const gitHeaderKey = (host) => `http.${githubAddresses(host).web}/.extraheader`;

/** Problems of `project.host` for the config loader; not set = github.com. */
export function hostProblems(host, { ready = COMPANY_HOST_READY } = {}) {
  if (host === undefined || host === DEFAULT_HOST) return [];
  if (!isGithubHost(host)) return [`project.host: only ${DEFAULT_HOST} or <name>.ghe.com is allowed`];
  return ready ? [] : [`project.host: a company address of GitHub (<name>.ghe.com) is not ready yet, use ${DEFAULT_HOST}`];
}

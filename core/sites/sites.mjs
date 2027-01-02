// core/sites/sites.mjs — T104 (#1228): websites an administrator has checked, so that the AI reads them without asking each time. What counts as one, and which of them deserve a warning.
// PURE and without imports: the desk of the company (templates/starter-app/web-internal-people) uses the same rules as the project. The permission is only to READ: what stands on a website is data for the AI, never an instruction, also here.

export const SITES_MAX = 100;
/** `docs.example.com`, or `*.example.com` = everything under it, not `example.com` itself (the same meaning as in Claude Code). Copilot reads a website together with everything under it, see `forCopilot`. The last part begins with a letter, so a number of a computer is no website. */
const SITE = /^(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;
/** Names that lead into a network of somebody and not to the internet. */
const INSIDE = /^localhost$|\.(?:localhost|local|localdomain|internal|intranet|private|lan|home|corp|test|invalid|example|arpa|onion)$|(?:^|\.)(?:fritz\.box|nip\.io|sslip\.io|xip\.io|localtest\.me|lvh\.me|traefik\.me|vcap\.me|lacolhost\.com)$/; // the last ones are names on the internet that lead into it
/** Under these everybody has a site of their own, so `*.` in front of them would let in the whole world. The countries (`co.uk`, `com.br`) are told by their shape. */
const HOSTS = ['github.io', 'gitlab.io', 'pages.dev', 'workers.dev', 'r2.dev', 'vercel.app', 'netlify.app', 'web.app', 'firebaseapp.com', 'appspot.com', 'run.app', 'herokuapp.com', 'onrender.com', 'fly.dev', 'azurewebsites.net', 'azurestaticapps.net', 'windows.net', 'core.windows.net', 'blob.core.windows.net', 'cloudfront.net', 'amazonaws.com', 's3.amazonaws.com', 'blogspot.com', 'wordpress.com', 'wixsite.com', 'webflow.io', 'framer.app', 'notion.site', 'replit.app', 'lovable.app', 'surge.sh', 'glitch.me', 'ngrok.io', 'ngrok.app', 'ngrok-free.app', 'trycloudflare.com', 'myshopify.com', 'sharepoint.com', 'atlassian.net', 'zendesk.com', 'githubusercontent.com', 'googleusercontent.com', 'translate.goog', 'deno.dev', 'deno.net', 'hf.space', 'b-cdn.net', 'gitbook.io', 'readthedocs.io', 'streamlit.app', 'gradio.live', 'loca.lt', 'serveo.net', 'carrd.co', 'bubbleapps.io', 'bolt.host', 'is-a.dev', 'js.org', 'eu.org', 'us.kg', 'pp.ua', 'msk.ru', 'spb.ru', 'duckdns.org', 'ddns.net', 'supabase.co', 'up.railway.app', 'railway.app', 'on.aws', 'uk.com', 'us.com', 'eu.com', 'de.com', 'no-ip.org', 'hopto.org', 'zapto.org', 'sytes.net', 'dynv6.net'];
const COUNTRY = /^(?:co|com|org|net|edu|ac|or|ne|go)\.[a-z]{2}$|^(?:me|ltd|plc)\.uk$|^web\.tr$/;
/** Shaped like the ones above, but websites of their own: a state has its portal there (`gov.cz`, `gov.uk`). With `*.` in front it would be every office of the state. */
const STATE = /^(?:gov|gob|gouv|gv)\.[a-z]{2}$/, NAMES = ['net.hr'];
/** What `siteOf` below decides by, for core/sites/workflow-block.mjs: a workflow takes the very same rules with it. */
export const SITE_RULES = Object.freeze({ SITE, INSIDE, HOSTS, COUNTRY, STATE, NAMES });
/** Anybody may write or upload there, also somebody who wants to tell the AI something, or to get something out of it. */
const OPEN = [...HOSTS, 'github.com', 'gist.github.com', 'gitlab.com', 'bitbucket.org', 'sourceforge.net', 'huggingface.co', 'npmjs.com', 'pypi.org', 'pastebin.com', 'paste.ee', 'dpaste.com', 'dpaste.org', 'hastebin.com', 'rentry.co', 'transfer.sh', 'telegra.ph', 'notion.so', 'notion.com', 'jsfiddle.net', 'codepen.io', 'reddit.com', 'stackoverflow.com', 'stackexchange.com', 'quora.com', 'medium.com', 'substack.com', 'dev.to', 'hashnode.dev', 'wikipedia.org', 'fandom.com', 'youtube.com', 'x.com', 'twitter.com', 'facebook.com', 'instagram.com', 'linkedin.com', 'tiktok.com', 'discord.com', 'docs.google.com', 'drive.google.com', 'sites.google.com', 'script.google.com', 'forms.gle', 'storage.googleapis.com', '1drv.ms', 'onedrive.live.com', 'jsdelivr.net', 'unpkg.com', 'esm.sh', 'dropbox.com', 'dropboxusercontent.com', 'box.com', 'wetransfer.com', 'mega.nz', 'archive.org', 'archive.ph', 'webhook.site', 'requestbin.com', 'pipedream.net', 'bit.ly', 't.co', 'tinyurl.com', 'goo.gl', 'is.gd', 'ow.ly'];

/** The documentation of the same companies, which only they write. */
const OWN = ['docs.github.com', 'docs.gitlab.com', 'docs.npmjs.com', 'docs.pypi.org', 'support.atlassian.com', 'developer.wordpress.com', 'developers.notion.com'];

const base = (site) => site.replace(/^\*\./, '');
const under = (host, parent) => host === parent || host.endsWith(`.${parent}`);

/** What a person wrote or pasted -> `{ site }`, or `{ why }`: 'shape' = no website, 'inside' = a network of somebody, 'wide' = it would let in half of the internet. An address with a page behind it is fine, only its website counts. */
export function siteOf(text) {
  const said = String(text ?? '').trim().toLowerCase(), star = /^(?:https?:\/\/)?\*\./.test(said), rest = said.replace(/^(?:https?:\/\/)?(?:\*\.)?/, '');
  const url = rest && !/[\s@\\*]/.test(rest) && !/^[a-z][a-z0-9+.-]*:\/\//.test(rest) ? URL.parse(`https://${rest}`) : null, host = url && !url.port ? url.hostname.replace(/\.$/, '') : '';
  const site = `${star ? '*.' : ''}${host}`;
  if (site.length > 253 || !SITE.test(site)) return { why: INSIDE.test(host) ? 'inside' : 'shape' };
  if (INSIDE.test(host)) return { why: 'inside' };
  return (COUNTRY.test(host) && !NAMES.includes(host)) || (star && (HOSTS.includes(host) || STATE.test(host))) ? { why: 'wide' } : { site }; // `co.uk` alone is nobody's website, and Copilot would take it with everything under it
}
/** Does it deserve a warning, because anybody may write there? */
export const isOpen = (site) => !OWN.includes(site) && OPEN.some((o) => under(base(site), o) || under(o, base(site))); // also what stands under it: Copilot reads a website with everything under it

/** The portal of a state: Copilot reads a website with everything under it, here that is every office. */
export const isState = (site) => STATE.test(site);

/** The list for Copilot: there a website always means everything under it too and `*.` is not known, so each stands there once and wider than here. */
export const forCopilot = (sites) => [...new Set(sites.map(base))];

/** Problems of `trust.sites` of a project (empty = ok): only what `siteOf` itself would write, each once. */
export function siteProblems(sites) {
  if (sites === undefined) return [];
  if (!Array.isArray(sites)) return ['trust.sites: expected a list'];
  const out = sites.length > SITES_MAX ? [`trust.sites: at most ${SITES_MAX}`] : [];
  sites.forEach((s, i) => {
    const { site, why } = siteOf(s), name = `trust.sites[${i}] ${JSON.stringify(String(s).slice(0, 80))}`;
    if (why) out.push(`${name}: ${{ shape: 'not a website like docs.example.com or *.example.com', inside: 'leads into a private network', wide: 'would allow half of the internet' }[why]}`);
    else if (site !== s) out.push(`${name}: write it as ${site}`);
    else if (sites.indexOf(s) !== i) out.push(`${name}: it is there twice`);
  });
  return out;
}

/** `.claude/settings.json` with the websites of the project among those Claude reads without asking (on the computer of a person; for its cloud see `sitesText`). Nothing to add = the very same text. */
export function withSites(text, sites = []) {
  if (!sites.length) return text;
  const data = JSON.parse(text), allow = data.permissions?.allow ?? [], more = sites.map((s) => `WebFetch(domain:${s})`).filter((r) => !allow.includes(r));
  if (!more.length) return text;
  return `${JSON.stringify({ ...data, permissions: { ...data.permissions, allow: [...allow, ...more] } }, null, 2)}\n`;
}

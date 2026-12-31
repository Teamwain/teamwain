// core/ui/previews.mjs — the part `previews` of `status.json` (T52c, #588): the open changes that have a built preview (T52a/T52b), so the Desk can show "Preview" + a QR code to scan with a phone.
// PUBLIC document: the number, the plain https address of the preview and our own QR SVG (T48b); never the title of a PR. The part is OPTIONAL: no preview, `app.previews: false` or a project without a web = no key at all.
import { PREVIEW_BRANCH, gateDecision, previewFolder, previewUrl } from '#adapters/deploy-pages/lib/preview.mjs';
import { domainOf } from './domain.mjs';
import { qrSvg } from './qr.mjs';
import { QR_SVG, httpsUrl } from './status.mjs';

export const MAX_PREVIEWS = 5;
const only = (obj, keys) => (obj && typeof obj === 'object' && !Array.isArray(obj) ? Object.keys(obj).filter((k) => !keys.includes(k)).map((k) => `unknown field ${k}`) : ['not an object']);
const FOLDER_RE = /^pr-([1-9][0-9]{0,8})$/;

const entries = async (api, repo, ref) => { const t = await api('GET', `/repos/${repo}/git/trees/${ref}`); return Array.isArray(t?.tree) ? t.tree : []; };

/**
 * The wanted numbers whose folder `pr-<N>/` holds a built app, so an `index.html`; a folder with `pictures/` only (T183: a private project without Pages) has no address to offer.
 * One read of the branch and one per wanted folder; a missing branch or a failed call = none, never a throw.
 */
async function folders(api, repo, numbers) {
  const have = new Set();
  try {
    for (const e of await entries(api, repo, PREVIEW_BRANCH)) {
      const number = e?.type === 'tree' ? Number(FOLDER_RE.exec(String(e.path))?.[1]) : NaN;
      if (!numbers.includes(number)) continue;
      try { if ((await entries(api, repo, e.sha)).some((f) => f?.type === 'blob' && f.path === 'index.html')) have.add(number); } catch { /* this one is not offered */ }
    }
  } catch { /* no branch */ }
  return have;
}

/**
 * @param {{ api: Function, repo: string, config: object, activity: object[] }} o `activity` = the list of `buildActivity` (its open PRs are the candidates)
 * @returns {Promise<{ number: number, url: string, qrSvg: string|null }[]>} empty = no key in the document
 */
export async function buildPreviews({ api, repo, config, activity }) {
  if (config?.adapters?.deploy !== 'pages' || !gateDecision(config).on) return [];
  const numbers = activity.filter((a) => a.kind === 'pr').map((a) => a.number).slice(0, MAX_PREVIEWS);
  if (!numbers.length) return [];
  const have = await folders(api, repo, numbers);
  const domain = domainOf(config) ?? undefined;
  const out = [];
  for (const number of numbers.filter((n) => have.has(n))) {
    const url = httpsUrl(previewUrl({ repo, domain, number }));
    if (!url) continue;
    let svg = null;
    try { svg = qrSvg(url); } catch { /* too long for the small encoder: the link is enough */ }
    out.push({ number, url, qrSvg: svg });
  }
  return out;
}

/** Problems of the optional `previews` part (an older document without it stays valid). @returns {string[]} */
export function previewsProblems(s) {
  if (!('previews' in s)) return [];
  if (!Array.isArray(s.previews) || s.previews.length > MAX_PREVIEWS) return [`previews: a list of at most ${MAX_PREVIEWS}`];
  const out = [];
  s.previews.forEach((p, n) => {
    const at = `previews[${n}]`;
    out.push(...only(p, ['number', 'url', 'qrSvg']).map((x) => `${at}: ${x}`));
    if (!Number.isInteger(p?.number) || p.number < 1) out.push(`${at}.number: positive integer`);
    const u = httpsUrl(p?.url);
    if (u === null || !new RegExp(`/preview/${previewFolder(p?.number)}/$`).test(new URL(u).pathname)) out.push(`${at}.url: the https address of the preview of this change`);
    if (p?.qrSvg !== null && !QR_SVG.test(p?.qrSvg ?? '')) out.push(`${at}.qrSvg: the SVG of the QR code or null`);
  });
  return out;
}

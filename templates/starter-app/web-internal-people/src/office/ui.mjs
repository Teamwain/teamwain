// Small pieces of the pages of the office (T103a, #1203). Plain forms, no script: everything works on an old phone too, and no code of a foreign text can run.
import { STYLE, STYLE_PATH } from './style.mjs';

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** EVERY value that is not written in this program goes through here, also into an attribute. */
export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ENTITIES[c]);

/** An address a page may link to; anything but https is no link. */
export const safeUrl = (value) => { const url = URL.parse(String(value ?? '')); return url?.protocol === 'https:' && !url.username && !url.password ? url.href : ''; };

export const button = (label, { name, value, main = false, pressed } = {}) => `<button class="btn${main ? ' main' : ''}"${name ? ` name="${esc(name)}" value="${esc(value)}"` : ''}${pressed === undefined ? '' : ` aria-pressed="${pressed}"`}>${esc(label)}</button>`;
export const link = (href, label, { main = false } = {}) => `<a class="btn${main ? ' main' : ''}" href="${esc(href)}">${esc(label)}</a>`;
/** A form that sends one change. `fields` = hidden values, `inner` = HTML made of the pieces here. */
export const form = (action, fields, inner, { files = false } = {}) => `<form class="stack" method="post"${files ? ' enctype="multipart/form-data"' : ''}><input type="hidden" name="action" value="${esc(action)}">${Object.entries(fields).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v)}">`).join('')}${inner}</form>`;
/** A form with nothing but one button. */
export const act = (action, fields, label, options) => form(action, fields, button(label, options));
export const field = (label, name, { type = 'text', value = '', max = 200, required = false, hint = '' } = {}) => `<label>${esc(label)}${type === 'area'
  ? `<textarea name="${esc(name)}" maxlength="${max}" rows="5"${required ? ' required' : ''}>${esc(value)}</textarea>`
  : `<input type="${type}" name="${esc(name)}" value="${esc(value)}"${type === 'color' || type === 'number' ? '' : ` maxlength="${max}"`}${required ? ' required' : ''}>`}${hint ? `<small>${esc(hint)}</small>` : ''}</label>`;
export const check = (label, name, on = false) => `<label class="check"><input type="checkbox" name="${esc(name)}" value="yes"${on ? ' checked' : ''}>${esc(label)}</label>`;

const OPTION = /<option(?: value="([^"]*)")?(?: selected)?>([^<]*)/g;
/** A change that did not work keeps what the person wrote: `html` with the values they sent back in the one form that has this action, opened when it is folded. A password (every key) is never written back. `id` = which of more forms with this action, by the hidden `id` right behind it. */
export function refill(html, action, sent, id) {
  const mark = `<input type="hidden" name="action" value="${esc(action)}">${id === undefined ? '' : `<input type="hidden" name="id" value="${esc(id)}">`}`, at = html.indexOf(mark);
  if (at < 0 || html.indexOf(mark, at + 1) >= 0) return html;
  const end = html.indexOf('</form>', at), said = (name) => sent.find(([k, v]) => esc(k) === name && typeof v === 'string')?.[1], picked = (name, value) => sent.some(([k, v]) => esc(k) === name && typeof v === 'string' && esc(v) === value);
  const elsewhere = said('place') !== undefined && !html.slice(at, end).includes(`name="place" value="${esc(said('place'))}"`); // a yes belongs to the place it was said for (which AI, which file), it is not offered for another one
  if (['aud', 'set'].some((name) => said(name) !== undefined && !html.slice(at, end).includes(`<input type="hidden" name="${name}" value="${esc(said(name))}">`) && html.slice(at, end).includes(`<input type="hidden" name="${name}" `))) return html; // the form that is left belongs to another connection
  const inner = html.slice(at + mark.length, end)
    .replace(/(<input type="(?:text|url|email|number|color)" name="([^"]*)" value=")[^"]*"/g, (all, start, name) => (said(name) === undefined ? all : `${start}${esc(said(name))}"`))
    .replace(/(<textarea name="([^"]*)"[^>]*>)[^<]*(?=<\/textarea>)/g, (all, start, name) => (said(name) === undefined ? all : start + esc(said(name))))
    .replace(/(<input type="checkbox" name="([^"]*)" value="([^"]*)")(?: checked)?>/g, (all, start, name, value) => (elsewhere ? all : `${start}${picked(name, value) ? ' checked' : ''}>`)) // one that is not ticked is not sent at all
    .replace(/(<input type="hidden" name="was" value=")[^"]*"/, (all, start) => (said('was') === undefined ? all : `${start}${esc(said('was'))}"`)) // goes with the ticks: what somebody marked in the meantime must not look like taken off by this person
    .replace(/(<input type="hidden" name="builder-was" value=")[^"]*/, (all, start) => start + esc(said('builder-was') ?? '')) // the same for the choice of who builds the app
    .replace(/<select name="([^"]*)"[^>]*>[^]*?<\/select>/g, (all, name) => ([...all.matchAll(OPTION)].some(([, value, text]) => picked(name, value ?? text)) ? all.replace(OPTION, (o, value, text) => `<option${value === undefined ? '' : ` value="${value}"`}${picked(name, value ?? text) ? ' selected' : ''}>${text}`) : all));
  const before = html.slice(0, at), fold = before.lastIndexOf('<details>');
  return (fold > before.lastIndexOf('</details>') ? `${before.slice(0, fold)}<details open>${before.slice(fold + 9)}` : before) + mark + inner + html.slice(end);
}

/** One row: two lines on the left, HTML on the right. `state` = ok | bad | off draws the dot. */
export const row = (title, note, right = '', { state, href } = {}) => {
  const words = `<div><strong>${esc(title)}</strong>${note ? `<span>${esc(note)}</span>` : ''}</div>`;
  const dot = state ? `<i class="dot ${state === 'ok' || state === 'bad' ? state : ''}" aria-hidden="true"></i>` : '';
  return `<li>${href ? `<a class="go" href="${esc(href)}">${dot}${words}</a>` : `${dot}${words}`}${right}</li>`;
};
export const rows = (list) => `<ul class="rows">${list.join('')}</ul>`;
export const section = (title, body, note = '') => `<section><h2>${esc(title)}</h2>${note ? `<p>${esc(note)}</p>` : ''}${body}</section>`;
/** Something that waits for a decision of the administrator. */
export const waiting = (title, note, buttons) => `<div class="wait"><div><strong>${esc(title)}</strong>${note ? `<p>${esc(note)}</p>` : ''}</div><div class="buttons">${buttons}</div></div>`;
export const SHOWN = 12;
/** Many apps with the same trouble are one card; `more` = the words for those that do not fit. */
export const waitingApps = (title, note, apps, more) => waiting(title, `${note}${apps.length > SHOWN ? ` (${more(apps.length - SHOWN)})` : ''}`, apps.slice(0, SHOWN).map((a) => link(`/app?id=${a.aud}`, a.name)).join(''));
export const head = (title, note = '') => `<div class="head"><h1>${esc(title)}</h1>${note ? `<p>${esc(note)}</p>` : ''}</div>`;

/** Date and time for people, in the zone and the language of the company. */
export const when = (at, lang, zone = 'Europe/Prague') => new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short', timeZone: zone }).format(new Date(at));

/** `2026-12-27T06:00` on the clock in `zone` -> milliseconds. Asked twice, because the offset of the zone may change between the guess and the answer. */
export function fromZone(text, zone) {
  const wall = Date.parse(`${text}Z`), offset = (ms) => Date.parse(`${new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short', timeStyle: 'medium' }).format(new Date(ms)).replace(' ', 'T')}Z`) - ms;
  return wall - offset(wall - offset(wall));
}

export const COLOUR = /^#[0-9a-f]{6}$/i;
export const light = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** The colour of the company with letters that can be read on it. @returns {string} CSS, '' = the look of Teamwain */
export const colours = (look) => (COLOUR.test(look?.accent ?? '') ? `:root{--accent:${look.accent};--on-accent:${light(look.accent) > 0.19 ? '#0b2236' : '#ffffff'}}` : '');

export const PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8', 'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; style-src 'self'; img-src 'self' data:; font-src 'self'; form-action 'self' https://login.microsoftonline.com https://www.dropbox.com; frame-ancestors 'none'; base-uri 'none'",
};

/** The whole page. `look` = { name, accent, logo } of the company, `nav` = [{ href, label, current }]. */
export function page({ lang, title, body, look = {}, nav = [], home = '/', status = 200, wide = false }) {
  const name = look.name || 'Teamwain', logo = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(look.logo ?? '') ? look.logo : '/mark.svg';
  const menu = nav.length ? `<nav>${nav.map((n) => `<a href="${esc(n.href)}"${n.current ? ' aria-current="page"' : ''}>${esc(n.label)}</a>`).join('')}</nav>` : '';
  return new Response(`<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/components.css"><link rel="stylesheet" href="${STYLE_PATH}"><link rel="stylesheet" href="/look.css"><div class="page${wide ? ' wide' : ''}"><header class="top"><a class="brand" href="${esc(home)}"><img src="${logo}" alt="">${esc(name)}</a></header>${menu}<main>${body}</main></div></html>`, { status, headers: PAGE_HEADERS });
}

/** The files every page needs. null = another address. */
export async function pageFile(path, env, look) {
  if (path === STYLE_PATH) return new Response(STYLE, { headers: { 'Content-Type': 'text/css; charset=utf-8' } });
  if (path === '/look.css') return new Response(colours(look), { headers: { 'Content-Type': 'text/css; charset=utf-8' } });
  if (path === '/theme.css' || path === '/components.css' || path === '/mark.svg' || /^\/fonts\/[\w.-]+$/.test(path)) return env.ASSETS.fetch(new Request(`https://assets.local${path}`));
  return null;
}

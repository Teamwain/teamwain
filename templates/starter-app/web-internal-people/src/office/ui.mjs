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
  ? `<textarea name="${esc(name)}" maxlength="${max}"${required ? ' required' : ''}>${esc(value)}</textarea>`
  : `<input type="${type}" name="${esc(name)}" value="${esc(value)}"${type === 'color' || type === 'number' ? '' : ` maxlength="${max}"`}${required ? ' required' : ''}>`}${hint ? `<small>${esc(hint)}</small>` : ''}</label>`;
export const check = (label, name, on = false) => `<label class="check"><input type="checkbox" name="${esc(name)}" value="yes"${on ? ' checked' : ''}>${esc(label)}</label>`;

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
export const head = (title, note = '') => `<div class="head"><h1>${esc(title)}</h1>${note ? `<p>${esc(note)}</p>` : ''}</div>`;

/** Date and time for people, in the zone and the language of the company. */
export const when = (at, lang, zone = 'Europe/Prague') => new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short', timeZone: zone }).format(new Date(at));

/** `2026-12-27T06:00` on the clock in `zone` -> milliseconds. Asked twice, because the offset of the zone may change between the guess and the answer. */
export function fromZone(text, zone) {
  const wall = Date.parse(`${text}Z`), offset = (ms) => Date.parse(`${new Intl.DateTimeFormat('sv-SE', { timeZone: zone, dateStyle: 'short', timeStyle: 'medium' }).format(new Date(ms)).replace(' ', 'T')}Z`) - ms;
  return wall - offset(wall - offset(wall));
}

const COLOUR = /^#[0-9a-f]{6}$/i;
const light = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** The colour of the company with letters that can be read on it. @returns {string} CSS, '' = the look of Teamwain */
export const colours = (look) => (COLOUR.test(look?.accent ?? '') ? `:root{--accent:${look.accent};--on-accent:${light(look.accent) > 0.19 ? '#0b2236' : '#ffffff'}}` : '');

export const PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8', 'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; style-src 'self'; img-src 'self' data:; font-src 'self'; form-action 'self' https://login.microsoftonline.com; frame-ancestors 'none'; base-uri 'none'",
};

/** The whole page. `look` = { name, accent, logo } of the company, `nav` = [{ href, label, current }]. */
export function page({ lang, title, body, look = {}, nav = [], home = '/', status = 200 }) {
  const name = look.name || 'Teamwain', logo = /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(look.logo ?? '') ? look.logo : '/mark.svg';
  const menu = nav.length ? `<nav>${nav.map((n) => `<a href="${esc(n.href)}"${n.current ? ' aria-current="page"' : ''}>${esc(n.label)}</a>`).join('')}</nav>` : '';
  return new Response(`<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(title)}</title><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="${STYLE_PATH}"><link rel="stylesheet" href="/look.css"><div class="page"><header class="top"><a class="brand" href="${esc(home)}"><img src="${logo}" alt="">${esc(name)}</a></header>${menu}<main>${body}</main></div></html>`, { status, headers: PAGE_HEADERS });
}

/** The files every page needs. null = another address. */
export async function pageFile(path, env, look) {
  if (path === STYLE_PATH) return new Response(STYLE, { headers: { 'Content-Type': 'text/css; charset=utf-8' } });
  if (path === '/look.css') return new Response(colours(look), { headers: { 'Content-Type': 'text/css; charset=utf-8' } });
  if (path === '/theme.css' || path === '/mark.svg' || /^\/fonts\/[\w.-]+$/.test(path)) return env.ASSETS.fetch(new Request(`https://assets.local${path}`));
  return null;
}

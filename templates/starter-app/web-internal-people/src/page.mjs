// The page "People" (T84b, #811): plain HTML forms, no script. Every value from the database goes through `esc`.
import { TEXTS } from './texts.mjs';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const button = (action, label, fields) => `<form method="post"><input type="hidden" name="action" value="${action}">${Object.entries(fields).map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`).join('')}<button>${esc(label)}</button></form>`;
const STYLE = 'body{font:16px/1.5 system-ui;max-width:60rem;margin:auto;padding:1rem}form{display:inline-block;margin:.2rem}td,th{text-align:left;vertical-align:top;padding:.4rem}table{border-collapse:collapse;width:100%}tr{border-top:1px solid #ccc}input,select,button{font:inherit;padding:.4rem}.error{color:#a00}';

function personRow(t, person, apps, allowed) {
  const { email, role } = person;
  const other = role === 'admin' ? 'make-user' : 'make-admin';
  const access = apps.map((a) => { const action = allowed.has(`${a.aud} ${email}`) ? 'deny' : 'allow'; return button(action, `${t[action]}: ${a.name}`, { email, aud: a.aud }); }).join('');
  return `<tr><td>${esc(email)}<br>${t[role]}</td><td>${access}</td><td>${button(other, t[other], { email })}${button('remove', t.remove, { email })}</td></tr>`;
}

/** @param {{ people: object[], apps: object[], grants: object[], history: object[] }} data @param {string} [error] a key of the texts */
export function renderPage(lang, data, error) {
  const t = TEXTS[lang];
  const allowed = new Set(data.grants.map((g) => `${g.aud} ${g.email}`));
  const body = `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${t.title}</title><style>${STYLE}</style>
<h1>${t.title}</h1>${error ? `<p class="error" role="alert">${t[error]}</p>` : ''}<p>${t.now}</p>
<table>${data.people.map((p) => personRow(t, p, data.apps, allowed)).join('')}</table>
<form method="post"><input type="hidden" name="action" value="add"><label>${t.email} <input name="email" type="email" required></label> <select name="role" aria-label="${t.user} / ${t.admin}"><option value="user">${t.user}</option><option value="admin">${t.admin}</option></select> <button>${t.add}</button></form>
<p>${t.typo}</p><p>${t.invite}</p><blockquote>${t.inviteText}</blockquote>
<h2>${t.apps}</h2>${data.apps.map((a) => `<p>${esc(a.name)} ${button('remove-app', t.remove, { aud: a.aud })}</p>`).join('')}
<form method="post"><input type="hidden" name="action" value="add-app"><label>${t.appName} <input name="name" maxlength="80" required></label> <label>${t.appAud} <input name="aud" pattern="[0-9a-f]{64}" required></label> <button>${t.add}</button></form>
<h2>${t.history}</h2><table>${data.history.map((h) => `<tr><td>${esc(h.at.slice(0, 16).replace('T', ' '))} UTC</td><td>${esc(h.actor)}</td><td>${esc(t[`h-${h.action}`])}</td><td>${esc(h.person)}</td><td>${esc(h.app)}</td></tr>`).join('')}</table></html>`;
  return new Response(body, {
    status: error ? 400 : 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" },
  });
}

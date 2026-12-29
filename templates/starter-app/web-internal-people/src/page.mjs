// The page "People" (T84b, #811): plain HTML forms. The only script copies the invitation (T92l, #868); without it everything else works. Every value from the database goes through `esc`.
import { menu } from './office/pages.mjs';
import { REMOVED_ADMIN } from './retention.mjs';
import { TEXTS } from './texts.mjs';

/** Copies the invitation; when the browser refuses, it selects the text. Fixed text, allowed by its hash only: nothing else on the page can run. */
export const COPY_SCRIPT = "document.addEventListener('click',async(e)=>{const b=e.target.closest('[data-copied]');if(!b)return;const text=b.parentElement.querySelector('blockquote');try{await navigator.clipboard.writeText(text.textContent);b.textContent=b.dataset.copied}catch{getSelection().selectAllChildren(text)}})";
/** SHA-256 of COPY_SCRIPT (a test compares them). */
const COPY_HASH = 'JCfaMNM9dRtgykBJG94Er1aMtYtO68wIf6hPnisRaC8=';
const CLOUDFLARE_MEMBERS = 'https://dash.cloudflare.com/?to=/:account/members';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const button = (action, label, fields) => `<form method="post"><input type="hidden" name="action" value="${action}">${Object.entries(fields).map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`).join('')}<button class="btn">${esc(label)}</button></form>`;

const anchor = (url, label) => `<a href="${esc(url)}" rel="noreferrer">${esc(label)}</a>`;
/** With an address from the settings a link, without it only the text. */
const maybeLink = (url, label) => (url ? anchor(url, label) : esc(label));

/** The invitation (T92l, #868). The administrator sends it from their own mailbox; nothing here sends anything. `lonely` = may not enter any app yet, so no code would come. */
function invitation(t, email, appsUrl, lonely) {
  const [before, after] = `${t.inviteText}${appsUrl ? `\n${t['invite-apps']} ${appsUrl}` : ''}`.split('{email}');
  const to = encodeURIComponent(email).replace('%40', '@');
  const mail = `mailto:${to}?subject=${encodeURIComponent(t['invite-subject'])}&body=${encodeURIComponent(`${before}${email}${after}`.replaceAll('\n', '\r\n'))}`;
  return `<div>${lonely ? `<p><strong>${t['invite-first']}</strong></p>` : ''}${appsUrl ? '' : `<p>${t['invite-link']}</p>`}<blockquote>${esc(before)}<strong>${esc(email)}</strong>${esc(after)}</blockquote><button type="button" class="btn" data-copied="${t.copied}">${t.copy}</button> ${anchor(mail, t.mail)}</div>`;
}

/** Right after a change by this administrator: the invitation of the added person, or where else to remove a creator or an administrator. */
function nextStep(t, data, { me, members, appsUrl }) {
  const last = data.history.find((h) => h.actor === me && h.person);
  if (last?.action.startsWith('add-') && data.people.some((p) => p.email === last.person)) {
    const lonely = !data.grants.some((g) => g.email === last.person);
    return `<section class="wait"><h2>${t.invite}</h2>${invitation(t, last.person, appsUrl, lonely)}</section>`;
  }
  // The role is unknown when the removal could not be saved (people.mjs): then rather say it.
  if (last?.action !== 'remove' || data.removed.find((r) => r.email === last.person)?.role === 'user') return '';
  return `<section class="wait" role="alert"><h2>${t.elsewhere} ${esc(last.person)}</h2><ul><li>${maybeLink(members, t['elsewhere-github'])}</li><li>${anchor(CLOUDFLARE_MEMBERS, t['elsewhere-cloudflare'])}</li><li>${t['elsewhere-ai']}</li></ul></section>`;
}

function personRow(t, person, apps, allowed, { members, appsUrl }) {
  const { email, role } = person;
  const others = ['user', 'creator', 'admin'].filter((r) => r !== role).map((r) => button(`make-${r}`, t[`make-${r}`], { email })).join('');
  const github = role === 'creator' ? `<br>${maybeLink(members, t['creator-github'])}` : '';
  const lonely = !apps.some((a) => allowed.has(`${a.aud} ${email}`));
  const access = apps.map((a) => { const action = allowed.has(`${a.aud} ${email}`) ? 'deny' : 'allow'; return button(action, `${t[action]}: ${a.name}`, { email, aud: a.aud }); }).join('');
  return `<tr><td>${esc(email)}<br>${t[role]}${github}<details><summary>${t.invite}</summary>${invitation(t, email, appsUrl, lonely)}</details></td><td>${access}</td><td>${others}${button('remove', t.remove, { email })}</td></tr>`;
}

const respond = (body, status = 200) => new Response(body, {
  status,
  headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'same-origin', 'Content-Security-Policy': `default-src 'none'; style-src 'self'; img-src 'self'; font-src 'self'; script-src 'sha256-${COPY_HASH}'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'` },
});
const head = (lang, title) => `<!doctype html><html lang="${lang}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/components.css"><link rel="stylesheet" href="/office.css"><link rel="stylesheet" href="/look.css"><div class="page people"><nav>${menu(lang, '/people').map((n) => `<a href="${n.href}"${n.current ? ' aria-current="page"' : ''}>${esc(n.label)}</a>`).join('')}</nav>`;
const time = (at) => `${esc(at.slice(0, 16).replace('T', ' '))} UTC`;

/** Are the apps closed for people, and the button for the other state (T92j, #866). An older database has no such button.
 *  That nobody gets in is said only with a proof of the gate (T92m, #1012): an older gate would still let people in. */
function stopPart(t, { state, actor, at, proof }) {
  const who = actor === REMOVED_ADMIN ? t[REMOVED_ADMIN] : actor;
  const ask = (action) => `<form method="get"><button class="btn" name="confirm" value="${action}">${t[action]}</button></form>`;
  if (state === 'open') return ask('close-apps');
  if (state === 'none') return '';
  if (!proof) {
    const asked = state === 'closed' ? `<p>${at ? `${t['closed-asked']} ${time(at)} (${esc(who)}) ` : ''}${ask('open-apps')}</p>` : '';
    return `<div class="fail unsure" role="alert"><strong>${t.unproven}</strong><p>${t['unproven-check']}</p><p>${t['unproven-do']}</p>${asked}</div>`;
  }
  if (state === 'closed') return `<div class="fail" role="alert"><strong>${at ? `${t.closed} ${time(at)} (${esc(who)})` : t['closed-now']}</strong> ${t.proven} ${time(proof)}. ${t['proven-for']} ${ask('open-apps')}</div>`;
  return `<p class="fail" role="alert"><strong>${t['stop-broken']}</strong></p>`;
}

/** People who can still be returned (T92k, #867); nobody = no such part. */
function removedPart(t, removed) {
  if (removed.length === 0) return '';
  const row = (r) => `<tr><td>${esc(r.email)}<br>${esc(t[r.role] ?? r.role)}</td><td>${esc(r.apps)}</td><td>${time(r.at)}</td><td>${button('restore', t.restore, { email: r.email })}</td></tr>`;
  return `<h2>${t.removed}</h2><p>${t['removed-what']}</p><table>${removed.map(row).join('')}</table>`;
}

/** The question before all apps are closed or opened: what happens and what does not. */
export function renderConfirm(lang, action) {
  const t = TEXTS[lang];
  return respond(`${head(lang, t[action])}
<h1>${t[action]}?</h1><p>${t[`${action}-what`]}</p>${button(action, t[action], {})} <a href="/people">${t.back}</a></html>`);
}

/** The question before somebody with another domain than the administrators is added (T92l, #868). */
export function renderForeign(lang, { email, role }) {
  const t = TEXTS[lang];
  return respond(`${head(lang, t.foreign)}
<h1>${t.foreign}</h1><p><strong>${esc(email)}</strong> (${t[role]})</p><p>${t[role === 'admin' ? 'foreign-admin' : 'foreign-what']}</p>${button('add', t['foreign-add'], { email, role, foreign: 'yes' })} <a href="/people">${t.back}</a></html>`);
}

/** @param {{ stop: object, removed: object[], people: object[], apps: object[], grants: object[], history: object[] }} data
 *  @param {{ me: string, members: string|null, appsUrl: string|null, next?: boolean, error?: string }} options `error` = a key of the texts, `next` = show the next step */
export function renderPage(lang, data, options) {
  const { error } = options;
  const t = TEXTS[lang];
  const allowed = new Set(data.grants.map((g) => `${g.aud} ${g.email}`));
  const apps = data.apps.filter((a) => a.aud !== data.desk); // the desk is for everybody on the list, nobody is let into it one by one
  const body = `${head(lang, t.title)}
<h1>${t.title}</h1>${error ? `<p class="fail" role="alert">${t[error]}</p>` : ''}${stopPart(t, data.stop)}${options.next ? nextStep(t, data, options) : ''}<p>${t.now}</p>
<table>${data.people.map((p) => personRow(t, p, apps, allowed, options)).join('')}</table>
<form method="post"><input type="hidden" name="action" value="add"><label>${t.email} <input name="email" type="email" required></label> <select name="role" aria-label="${t.user} / ${t.creator} / ${t.admin}"><option value="user">${t.user}</option><option value="creator">${t.creator}</option><option value="admin">${t.admin}</option></select> <button class="btn main">${t.add}</button></form>
<p>${t.typo}</p>
${removedPart(t, data.removed)}<h2>${t.apps}</h2>${data.apps.map((a) => `<p>${esc(a.name)} ${button('remove-app', t.remove, { aud: a.aud })}</p>`).join('')}
<form method="post"><input type="hidden" name="action" value="add-app"><label>${t.appName} <input name="name" maxlength="80" required></label> <label>${t.appAud} <input name="aud" pattern="[0-9a-f]{64}" required></label> <button class="btn">${t.add}</button></form>
<h2>${t.history}</h2><table class="history">${data.history.map((h) => `<tr><td>${time(h.at)}</td><td>${esc(h.actor)}</td><td>${esc(t[`h-${h.action}`])}</td><td>${esc(h.person)}</td><td>${esc(h.app)}</td></tr>`).join('')}</table><script>${COPY_SCRIPT}</script></html>`;
  return respond(body, error ? 400 : 200);
}

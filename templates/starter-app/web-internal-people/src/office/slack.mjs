// Slack (T105, #1230): the messages of one channel as a table. The office has the key of a robot the company made for it; it reads only channels somebody invited that robot to, and here only the one an administrator connected. Never private messages.
// Checked in the documentation 27. 12. 2026, not yet with a real Slack.
import { MOST, allowance } from './drive.mjs';
import { fail, outside } from './microsoft.mjs';
import { LIMITS, long, tidy } from './tabular.mjs';

const API = 'https://slack.com/api/', LIMIT_MS = 15_000, PAGE = 500, PEOPLE = 500;
export const SLACK_DAYS = 90, SLACK_KEY = /^xoxb-[A-Za-z0-9-]{20,250}$/;
/** The same names in every language: an app is written against them. */
export const SLACK_COLUMNS = Object.freeze(['Time', 'Who', 'Text', 'Replies']);
/** All the office ever needs. A key that may do more is taken, but the page says so. */
const ENOUGH = new Set(['channels:history', 'channels:read', 'groups:history', 'groups:read', 'users:read']);
const WHY = { invalid_auth: 'refused', not_authed: 'refused', account_inactive: 'refused', token_revoked: 'refused', token_expired: 'refused', missing_scope: 'scope', channel_not_found: 'lost', not_in_channel: 'lost', is_archived: 'lost', access_denied: 'lost', channel_is_limited_access: 'lost', method_not_supported_for_channel_type: 'lost' };

async function ask(ctx, key, method, fields = {}) {
  const res = await outside(() => ctx.fetch(`${API}${method}`, { method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString(), signal: AbortSignal.timeout(LIMIT_MS) }));
  if (!res.ok) { await res.body?.cancel(); return fail('away'); }
  const said = await outside(() => res.json());
  return said?.ok === true ? { ...said, scopes: res.headers.get('x-oauth-scopes') ?? '' } : fail(WHY[said?.error] ?? 'away');
}
/** Does the key work, to which Slack does it lead, and what may it do that we never need? @returns {Promise<{ more: string[], team: string }>} */
export async function trySlack(ctx, key) {
  const { scopes, team_id: team } = await ask(ctx, key, 'auth.test');
  return { team: String(team ?? ''), more: scopes.split(',').map((s) => s.trim()).filter((s) => s && !ENOUGH.has(s)) };
}
/** `https://acme.slack.com/archives/C0…` or `https://app.slack.com/client/T0…/C0…`: the number of the channel, or null. A private message (`D…`) is none. */
export function channelId(link) {
  const url = URL.parse(String(link ?? ''));
  if (url?.protocol !== 'https:' || url.username || !/^[a-z0-9.-]+\.slack\.com$/.test(url.hostname)) return null;
  return /^\/(?:archives|client\/[TE][A-Z0-9]+)\/([CG][A-Z0-9]{6,20})(?:\/|$)/.exec(url.pathname)?.[1] ?? null;
}
export async function findChannel(ctx, key, channel) {
  const { channel: c } = await ask(ctx, key, 'conversations.info', { channel });
  if (!c || c.is_im || c.is_mpim || c.is_member !== true) fail('lost'); // the robot sees that an open channel is there, but reads it only as its member
  return { what: 'list', name: `#${tidy(c.name)}`.slice(0, 120), place: { list: c.id } };
}

/** Names of people, only when somebody may see them. */
async function names(ctx, key, count) {
  const out = new Map();
  for (let cursor = ''; cursor !== null;) {
    allowance(ctx, count);
    const got = await ask(ctx, key, 'users.list', { limit: String(PEOPLE), ...(cursor ? { cursor } : {}) });
    for (const u of got.members ?? []) out.set(u.id, tidy(u.profile?.display_name || u.profile?.real_name || u.real_name || u.name));
    cursor = got.response_metadata?.next_cursor || null;
  }
  return out;
}
const AMP = { '&lt;': '<', '&gt;': '>', '&amp;': '&' };
/** A page of a person, in every shape Slack has for it: `acme.slack.com/team/U2`, `app.slack.com/client/T0/user_profile/U2`, `slack://user?id=U2`. */
const OF_PERSON = /^(?:slack:\/\/user\b|https?:\/\/(?:[a-z0-9.-]+\.)?slack\.com\/(?:[^?#]*\/)?(?:team|user_profile)\/)/i, ADDRESS = /[\p{L}\p{M}\p{N}._%+-]{1,64}@(?:(?:[\p{L}\p{M}\p{N}-]{1,63}\.){1,8}\p{L}[\p{L}\p{M}\p{N}-]{1,62}|\d{1,3}(?:\.\d{1,3}){3})/gu;
/** The text as people see it. A mentioned person has no name here, nor their address: the column `Who` is what names are allowed with, and an app may have only this one. */
const words = (text) => String(text ?? '').replace(/<([^<>|]*)(?:\|([^<>]*))?>/g, (all, what, label) => (/^@/.test(what) || OF_PERSON.test(what) ? '@…' : /^mailto:/.test(what) ? '…' : /^#/.test(what) ? `#${label || '…'}` : /^!/.test(what) ? `@${label?.replace(/^@/, '') || what.slice(1).split('^')[0]}` : label && label !== what ? `${label} (${what})` : what)).replace(/&(?:lt|gt|amp);/g, (c) => AMP[c]).replace(ADDRESS, '…');
/** "Jana has joined the channel" and the like is not what people wrote. */
const TOLD = /^(?:channel_|group_|bot_add|bot_remove|pinned_item|unpinned_item|reminder_add|huddle_thread)/;

/** At most so many messages fit into the questions of one round. */
export const SLACK_ROWS = MOST.asks * PAGE;
/** The last ninety days of the channel, the newest first. Answers in threads come only as their number. */
export async function slackGrid(ctx, key, { list }, only = null) {
  const count = { asks: 0 }, columns = only ? SLACK_COLUMNS.filter((c) => Object.hasOwn(only, c)) : [...SLACK_COLUMNS], found = [], oldest = String(Math.floor(ctx.now / 1000) - SLACK_DAYS * 86_400);
  if (!columns.length) fail('file');
  for (let cursor = ''; cursor !== null;) {
    allowance(ctx, count);
    const got = await ask(ctx, key, 'conversations.history', { channel: list, oldest, limit: String(PAGE), ...(cursor ? { cursor } : {}) });
    if (!Array.isArray(got.messages)) fail('away');
    found.push(...got.messages.filter((m) => m.type === 'message' && !TOLD.test(m.subtype ?? '')));
    if (found.length > LIMITS.rows) fail('many');
    cursor = got.has_more ? got.response_metadata?.next_cursor || fail('away') : null;
  }
  const who = columns.includes('Who') ? await names(ctx, key, count) : null;
  const value = { Time: (m) => new Date(Number(m.ts) * 1000).toISOString().slice(0, 16), Who: (m) => who.get(m.user) || tidy(m.username) || null, Text: (m) => { const s = words(m.text).trim(), files = (m.files ?? []).map((f) => tidy(f?.name) || '…').join(', '); return s || files ? long([s, files && `[${files}]`].filter(Boolean).join(' ')) : m.attachments?.length || m.blocks?.length ? '[…]' : null; }, Replies: (m) => Number(m.reply_count) || 0 };
  return { rows: [columns, ...found.map((m) => columns.map((c) => value[c](m)))], sheets: [], keys: columns };
}

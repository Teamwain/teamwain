// Calendars of Google and Microsoft 365 (T116, #1255; Filip 27. 12. 2026): what is on, as a table. Only a calendar somebody shared with the address of the company (Google), or whose mailbox an administrator put into one group (Microsoft).
// Never the description, who is invited, attachments or the link into a meeting: such a link lets people in. A private event is only a time. Checked in the documentation 27. 12. 2026, not yet with a real calendar.
import { MOST, allowance } from './drive.mjs';
import { GRAPH, fail, graph, outside } from './microsoft.mjs';
import { LIMITS, long, tidy } from './tabular.mjs';

export const CALENDAR_DAYS = Object.freeze({ back: 30, ahead: 180 });
/** The same names in every language: an app is written against them. A time is in UTC and says so (`Z`), a whole day is a date and `End` is its last day. */
export const CALENDAR_COLUMNS = Object.freeze(['Start', 'End', 'What', 'Where', 'Who', 'Status']);
const LIMIT_MS = 20_000, DAY = 86_400_000, PAGE = { google: 2500, m365: 500 }, HIDDEN = '…';
const MAIL = /^[\w.+%-]{1,120}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;

/** The number of a Google calendar: as its settings show it, or from a link that shares it. Null = neither. */
export function googleCalendarId(text) {
  const said = String(text ?? '').trim(), url = URL.parse(said);
  if (MAIL.test(said)) return said.toLowerCase();
  if (url?.protocol !== 'https:' || url.hostname !== 'calendar.google.com' || url.username) return null;
  let id = url.searchParams.get('src');
  try { id ??= atob((url.searchParams.get('cid') ?? '').replaceAll('-', '+').replaceAll('_', '/')); } catch { return null; }
  return MAIL.test(id) ? id.toLowerCase() : null;
}
/** The address of a mailbox (a person, a room, a shared one). */
export const mailbox = (text) => { const said = String(text ?? '').trim().toLowerCase(); return MAIL.test(said) ? said : null; };

/** Whole days, so that an unchanged calendar reads the same every quarter of an hour. */
const range = (now) => { const today = Math.floor(now / DAY) * DAY; return [new Date(today - CALENDAR_DAYS.back * DAY).toISOString(), new Date(today + CALENDAR_DAYS.ahead * DAY).toISOString()]; };
/** Of a link only where it leads: the rest may hold the key to the meeting. People write it without `https://` too, and programs have their own beginning (`zoommtg://`). */
const words = (text) => {
  const s = long(tidy(String(text ?? '').replace(/\p{Cf}/gu, '')))
    .replace(/(?:[a-z][a-z0-9+.-]{1,20}:)?[\\/]{0,2}(?:[^\s\\/@<>"]{1,200}@)?((?:[\p{L}\p{N}-]{1,63}\.){1,8}\p{L}{2,63})(?::\d{1,5})?[\\/?#][^\s<>"]*/giu, '$1')
    .replace(/https?:[\\/]{2}(?:[^\s\\/@<>"]{1,200}@)?([^\s\\/?#<>"]+)[^\s<>"]*/gi, '$1')
    .replace(/[a-z][a-z0-9+.-]{1,20}:[\\/][^\s<>"]*/gi, '…')
    .replace(/,+\s*\d[\d ]*#/g, '');
  return s || null;
};
const minute = (text) => { const at = Date.parse(text); return Number.isFinite(at) ? `${new Date(at).toISOString().slice(0, 16)}Z` : null; };
const dayBefore = (date) => { const at = Date.parse(`${date}T00:00:00Z`); return Number.isFinite(at) ? new Date(at - DAY).toISOString().slice(0, 10) : null; };
/** One event as a row; `e` = the same shape from both. `last` = the day after the last one, as both say it. */
function rowOf(e, columns) {
  const hide = (v) => (e.secret ? null : v), value = { Start: e.day ? e.start : minute(e.start), End: e.day ? dayBefore(e.end) : minute(e.end), What: e.secret ? HIDDEN : words(e.what), Where: hide(words(e.where)), Who: hide(tidy(e.who).replace(/\S+@\S+/g, '').trim() || null), Status: e.status };
  return columns.map((c) => value[c]);
}
/** Reads every page and makes the table. `pages(count)` gives lists of events in our shape. */
async function grid(pages, only) {
  const columns = only ? CALENDAR_COLUMNS.filter((c) => Object.hasOwn(only, c)) : [...CALENDAR_COLUMNS], rows = [];
  if (!columns.length) fail('file');
  for await (const events of pages) {
    rows.push(...events.map((e) => rowOf(e, columns)));
    if (rows.length > LIMITS.rows) fail('many');
  }
  return { rows: [columns, ...rows], sheets: [], keys: columns };
}

const GOOGLE_FIELDS = 'summary,accessRole,nextPageToken,items(status,summary,location,visibility,transparency,eventType,start,end,organizer(displayName),attendees(self,responseStatus))';
/** One page of a Google calendar. Of the invited people only the answer of the calendar itself comes back (`maxAttendees`, `self`): an event somebody turned down does not take their time. Birthdays and where people work today are nobody's business here, so they are not even asked for. */
async function googlePage(ctx, key, id, page, size = PAGE.google) {
  const [timeMin, timeMax] = range(ctx.now), q = new URLSearchParams({ singleEvents: 'true', orderBy: 'startTime', timeMin, timeMax, timeZone: 'UTC', maxResults: String(size), maxAttendees: '1', fields: GOOGLE_FIELDS, ...(page ? { pageToken: page } : {}) });
  for (const type of ['default', 'focusTime', 'fromGmail', 'outOfOffice']) q.append('eventTypes', type);
  const res = await outside(() => ctx.fetch(`https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(id)}/events?${q}`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(LIMIT_MS) }));
  if (res.ok) { const got = await outside(() => res.json()); return got.accessRole === 'freeBusyReader' || got.accessRole === 'none' ? fail('half') : Array.isArray(got.items) || got.items === undefined ? got : fail('away'); }
  if (res.status !== 403) { await res.body?.cancel(); return fail(res.status === 404 ? 'lost' : 'away'); }
  const { error } = await res.json().catch(() => ({})) ?? {}, why = `${error?.errors?.[0]?.reason ?? ''} ${error?.details?.map((d) => d?.reason).join(' ') ?? ''}`;
  return fail(/accessNotConfigured|SERVICE_DISABLED/i.test(why) ? 'off' : /limit_?exceeded|quota/i.test(why) ? 'away' : /insufficient|SCOPE/i.test(why) ? 'refused' : 'lost');
}
const answer = (e) => e.attendees?.find((a) => a.self === true)?.responseStatus;
const fromGoogle = (e) => ({ day: Boolean(e.start?.date), start: e.start?.date ?? e.start?.dateTime, end: e.end?.date ?? e.end?.dateTime, what: e.summary, where: e.location, who: e.organizer?.displayName, secret: ['private', 'confidential'].includes(e.visibility), status: e.eventType === 'outOfOffice' ? 'away' : e.transparency === 'transparent' || answer(e) === 'declined' ? 'free' : e.status === 'tentative' || answer(e) === 'tentative' ? 'tentative' : 'busy' });
export const googleCalendar = (ctx, key, { calendar }, only = null) => grid((async function* pages() {
  const count = { asks: 0 };
  for (let next = ''; next !== null;) { allowance(ctx, count); const got = await googlePage(ctx, key, calendar, next); yield (got.items ?? []).filter((e) => e.status !== 'cancelled').map(fromGoogle); next = got.nextPageToken || null; }
}()), only);

const SHOWS = { free: 'free', tentative: 'tentative', oof: 'away', workingElsewhere: 'elsewhere' };
const fromMicrosoft = (e) => ({ day: e.isAllDay === true, start: e.isAllDay ? String(e.start?.dateTime ?? '').slice(0, 10) : `${e.start?.dateTime}Z`, end: e.isAllDay ? String(e.end?.dateTime ?? '').slice(0, 10) : `${e.end?.dateTime}Z`, what: e.subject, where: e.location?.displayName, who: e.organizer?.emailAddress?.name, secret: e.sensitivity !== undefined && e.sensitivity !== 'normal', status: SHOWS[e.showAs] ?? 'busy' });
async function microsoftPage(ctx, key, path) {
  const res = await graph(ctx, key, path, { headers: { Prefer: 'outlook.timezone="UTC"' } });
  if (res.ok) { const got = await outside(() => res.json()); return Array.isArray(got?.value) ? got : fail('away'); }
  await res.body?.cancel();
  return fail(res.status === 403 || res.status === 404 ? 'lost' : res.status === 401 ? 'refused' : 'away');
}
const firstPage = (ctx, calendar, size) => { const [startDateTime, endDateTime] = range(ctx.now); return `/users/${encodeURIComponent(calendar)}/calendar/calendarView?${new URLSearchParams({ startDateTime, endDateTime, $orderby: 'start/dateTime', $top: String(size), $select: 'subject,start,end,isAllDay,location,organizer,sensitivity,showAs,isCancelled' })}`; };
export const microsoftCalendar = (ctx, key, { calendar }, only = null) => grid((async function* pages() {
  const count = { asks: 0 };
  for (let next = firstPage(ctx, calendar, PAGE.m365); next;) {
    allowance(ctx, count);
    const got = await microsoftPage(ctx, key, next), more = got['@odata.nextLink'];
    yield got.value.filter((e) => e.isCancelled !== true).map(fromMicrosoft);
    if (more !== undefined && !String(more).startsWith(`${GRAPH}/`)) fail('away');
    next = more ? more.slice(GRAPH.length) : null;
  }
}()), only);

/** Do we get to it? Asked before it is written down. `half` = only busy and free is shared with us, `off` = Google has calendars switched off in the project of the company. */
export const tryCalendar = (ctx, kind, key, calendar) => (kind === 'google' ? googlePage(ctx, key, calendar, '', 1) : microsoftPage(ctx, key, firstPage(ctx, calendar, 1)));

export const GROUP = 'Company desk calendars';
/**
 * One text for whoever looks after Exchange: a group, and the right to read calendars of the mailboxes in it and of no others (https://learn.microsoft.com/exchange/permissions-exo/application-rbac). Until somebody is in the group we see nothing. It may be run again.
 * It is one block, so a terminal does not go on with the next line after a fault, and "Done" is said only at the end. The commands of Exchange look at the global preference, not at the one of the block. The right carries the number of the app: a new app in Entra ID gets its own.
 */
export const calendarScript = ({ client }) => `& {
$Before = $global:ErrorActionPreference; $global:ErrorActionPreference = "Stop"
try {
Connect-ExchangeOnline -Device
$App = "${client}"
$Id = az ad sp show --id $App --query id -o tsv
if (-not $Id) { throw "The app $App is not in this Microsoft 365. Are you signed in to the right company?" }
if (-not (Get-DistributionGroup -Filter "Name -eq '${GROUP}'")) { New-DistributionGroup -Name "${GROUP}" -Alias company-desk-calendars -Type Security -MemberJoinRestriction Closed | Out-Null; Set-DistributionGroup "${GROUP}" -HiddenFromAddressListsEnabled $true }
$Group = (Get-DistributionGroup "${GROUP}").DistinguishedName
if (-not $Group) { throw "The group is not ready yet. Run the same text again in a few minutes." }
if (-not (Get-ServicePrincipal | Where-Object AppId -eq $App)) { New-ServicePrincipal -AppId $App -ObjectId $Id -DisplayName "Company office" | Out-Null }
if (-not (Get-ManagementScope | Where-Object Name -eq "${GROUP}")) { New-ManagementScope -Name "${GROUP}" -RecipientRestrictionFilter "MemberOfGroup -eq '$Group'" | Out-Null }
if (-not (Get-ManagementRoleAssignment | Where-Object Name -eq "${GROUP} $App")) { New-ManagementRoleAssignment -Name "${GROUP} $App" -App $App -Role "Application Calendars.Read" -CustomResourceScope "${GROUP}" | Out-Null }
"Done. Now add mailboxes to the group ${GROUP}."
} finally { $global:ErrorActionPreference = $Before }
}`;

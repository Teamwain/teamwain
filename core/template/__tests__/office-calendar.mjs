// T116 (#1255): calendars. Google and Microsoft are made up here from their documentation (27. 12. 2026), names invented; the real ones are tried with an administrator.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { APP } from './internal-helpers.mjs';
import { change, page, shownOn } from './office-base.mjs';
import { start, withGoogle } from './office-google.mjs';
import { allow, connected, jobs } from './office-links.mjs';

const ID = 'c_0123@group.calendar.google.com', ROOM = 'meeting.room@acme.example', ALL = ['Start', 'End', 'What', 'Where', 'Who', 'Status'], DAY = 86_400_000;
const add = (w, kind, calendar, name = 'Bookings') => change(w, '/links', { action: `${kind}-calendar`, calendar, name }), next = async (w, minutes = 15) => { w.clock += minutes * 60_000; await jobs(w); };
const read = async (w, title = 'Bookings') => { const r = await w.call(APP, 'read', title); return r.error ?? r.rows; };
const linked = async (w, columns, set = 1) => { await change(w, '/links', { action: 'link-make', aud: APP, set }); await allow(w, columns, set); await jobs(w); };
/** The administrator ticks these columns and sends what the page wrote. */
const choose = async (w, columns, id = 1) => { const { text } = await page(w, `/source?id=${id}`), keys = [...text.matchAll(/name="key" value="([^"]*)"/g)].map((m) => m[1].replaceAll('&quot;', '"')); return { text, sent: await change(w, `/source?id=${id}`, [['action', 'source-names'], ['id', String(id)], ['shown', shownOn(text)], ['top', '0'], ...columns.map((c) => ['column', c]), ...keys.map((k) => ['key', k])]) }; };

/** `c.shared` = calendars the address may see, with what role. Two events on a page. */
async function withCalendar(w) {
  const g = await withGoogle(w), files = w.net['www.googleapis.com'], c = w.cal = { shared: new Map(), events: [], off: false, said: null, size: 2, asked: [] };
  w.net['www.googleapis.com'] = async (url, init) => {
    const u = new URL(String(url)), q = u.searchParams, id = /^\/calendar\/v3\/calendars\/([^/]+)\/events$/.exec(u.pathname)?.[1]; if (!id) return files(url, init);
    assert.equal(init.headers.Authorization, 'Bearer office'); assert.equal(init.method ?? 'GET', 'GET'); c.asked.push(q); if (g.down) return Response.json({}, { status: g.down });
    if (c.off) return Response.json({ error: { code: 403, errors: [{ reason: 'accessNotConfigured' }], details: [{ reason: 'SERVICE_DISABLED' }] } }, { status: 403 });
    if (c.said) return Response.json({ error: { code: 403, errors: [{ reason: c.said }] } }, { status: 403 });
    const accessRole = c.shared.get(decodeURIComponent(id)); if (!accessRole) return Response.json({ error: { code: 404, errors: [{ reason: 'notFound' }] } }, { status: 404 });
    const from = Number(q.get('pageToken') ?? 0), size = Math.min(c.size, Number(q.get('maxResults'))); return Response.json({ summary: 'jana@acme.example', accessRole, items: c.events.slice(from, from + size), ...(from + size < c.events.length ? { nextPageToken: String(from + size) } : {}) });
  };
  return c;
}
const at = (w, days, time) => `${new Date(w.clock + days * DAY).toISOString().slice(0, 10)}${time ?? ''}`;

export const CALENDAR_SCENARIOS = {
  'calendar: Google: only what was shared with the address, whole; the page says what is missing': async (w) => {
    const c = await withCalendar(w); assert.match((await add(w, 'google', ID)).text, /no calendar ID/, 'Google is not connected yet'); await start(w); const { text } = await page(w, '/links'); assert.match(text, /Connect a calendar[^]*choose &quot;See all event details&quot;[^]*name="calendar"/);
    for (const bad of ['', 'x', 'https://evil.example/?src=a@b.example', 'https://calendar.google.com.evil.example/calendar/embed?src=a%40b.example', 'https://calendar.google.com/calendar/u/0/r', 'a@b.example/../x']) assert.match((await add(w, 'google', bad)).text, /no calendar ID/, bad); assert.equal(c.asked.length, 0);
    assert.match((await add(w, 'google', ID)).text, /We cannot get to this calendar\. Share it in Google with company-office@/); c.shared.set(ID, 'freeBusyReader'); assert.match((await add(w, 'google', ID)).text, /shares with us only when it is free/); c.off = true; assert.match((await add(w, 'google', ID)).text, /presses Enable[^]*calendar-json\.googleapis\.com\?project=123456789012/); c.off = false; assert.equal(w.db.rows('SELECT * FROM sources').length, 0);
    c.shared.set(ID, 'reader'); for (const bad of ['', ' ', 'x'.repeat(61)]) assert.equal((await add(w, 'google', ID, bad)).status, 400, 'a name is needed'); assert.equal((await add(w, 'google', `https://calendar.google.com/calendar/embed?src=${encodeURIComponent(ID)}&ctz=Europe%2FPrague`)).to, '/source?id=1'); assert.equal((await add(w, 'google', `https://calendar.google.com/calendar/u/0?cid=${btoa(ID).replace(/=+$/, '')}`)).to, '/source?id=1', 'the same one'); assert.deepEqual(w.db.rows('SELECT kind, what, name FROM sources'), [{ kind: 'google', what: 'list', name: 'Bookings' }]);
    assert.ok(!(await page(w, '/links')).text.includes('jana@acme.example'), 'the name Google has for it is an address of a person'); const [q] = c.asked.slice(-1); assert.match(`${q.get('timeMin')} ${q.get('timeMax')}`, /^\S+T00:00:00\.000Z \S+T00:00:00\.000Z$/); assert.deepEqual([q.get('singleEvents'), q.get('timeZone'), q.getAll('eventTypes')], ['true', 'UTC', ['default', 'focusTime', 'fromGmail', 'outOfOffice']]); assert.doesNotMatch(q.get('fields').replace('attendees(self,responseStatus)', ''), /description|attendees|hangoutLink|conferenceData|attachments|email/); assert.equal(q.get('maxAttendees'), '1', 'of the invited only the calendar itself');
  },
  'calendar: Google: a table of what is on; a private event is only a time, a link into a meeting never comes in': async (w) => {
    const c = await withCalendar(w); c.shared.set(ID, 'reader'); await start(w); const t = (days, time) => ({ dateTime: at(w, days, time) });
    c.events = [
      { status: 'confirmed', summary: 'Delivery  of steel', location: 'Hall 2', start: t(1, 'T09:00:00+01:00'), end: t(1, 'T10:30:00+01:00'), organizer: { displayName: 'Jana Nova' } },
      { status: 'confirmed', summary: 'Doctor', location: 'Hospital', visibility: 'private', start: t(2, 'T09:00:00Z'), end: t(2, 'T10:00:00Z'), organizer: { displayName: 'Petr Maly' } },
      { status: 'confirmed', summary: 'Fair', transparency: 'transparent', start: { date: at(w, 3) }, end: { date: at(w, 5) }, organizer: { displayName: 'petr@acme.example' } },
      { status: 'tentative', summary: 'Call https://zoom.example/j/1?pwd=SECRET now', location: 'https://meet.example/abc-SECRET', start: t(4, 'T09:00:00Z'), end: t(4, 'T09:30:00Z') },
      { status: 'confirmed', eventType: 'outOfOffice', start: t(5, 'T00:00:00Z'), end: t(6, 'T00:00:00Z') }, { status: 'cancelled', summary: 'Gone', start: t(6, 'T09:00:00Z'), end: t(6, 'T09:30:00Z') },
    ];
    await add(w, 'google', ID); const { text, sent } = await choose(w, ALL); assert.equal(sent.status, 303); assert.match(text, /value="What" checked/); assert.match(text, /value="Who">/, 'names of people are not offered by themselves'); assert.match(text, /such as &quot;doctor&quot;/); assert.ok(!/Hospital|Petr|SECRET/.test(text));
    await linked(w, ALL); assert.deepEqual(await read(w), [
      [at(w, 1, 'T08:00Z'), at(w, 1, 'T09:30Z'), 'Delivery of steel', 'Hall 2', 'Jana Nova', 'busy'], [at(w, 2, 'T09:00Z'), at(w, 2, 'T10:00Z'), '…', null, null, 'busy'], [at(w, 3), at(w, 4), 'Fair', null, null, 'free'],
      [at(w, 4, 'T09:00Z'), at(w, 4, 'T09:30Z'), 'Call zoom.example now', 'meet.example', null, 'tentative'], [at(w, 5, 'T00:00Z'), at(w, 6, 'T00:00Z'), null, null, null, 'away'],
    ]);
    const mark = () => w.db.rows('SELECT mark FROM sources')[0].mark, before = mark(); await next(w); assert.equal(mark(), before, 'the same a quarter of an hour later'); await choose(w, ['Start', 'What']); await next(w); assert.deepEqual((await read(w))[0], [at(w, 1, 'T08:00Z'), 'Delivery of steel'], 'only what is confirmed');
    c.shared.clear(); await next(w); assert.equal(await read(w), 'lost', 'no longer shared: the apps get nothing'); assert.equal(w.db.rows('SELECT * FROM set_rows').length, 0);
    // T122 (#1270): what was lost and is back is said once, and nobody has to do anything
    const told = () => w.db.rows("SELECT kind FROM notices WHERE kind LIKE 'source-%' ORDER BY id").map((r) => r.kind); c.shared.set(ID, 'reader'); await next(w); assert.equal((await read(w))[0][1], 'Delivery of steel'); assert.deepEqual(told(), ['source-lost', 'source-back']); await next(w); assert.equal(told().length, 2); assert.match((await page(w, '/')).text, /the data are back[^]*We read &quot;Bookings&quot; again\. There is nothing you have to do\./);
  },
  'calendar: Microsoft: only mailboxes in the group; the text for the administrator gives no right to the others': async (w) => {
    const { back } = await connected(w); await back(); const graph = w.net['graph.microsoft.com'], m = { group: false, busy: false, asked: [], events: [], evil: false }; const { text } = await page(w, '/links'), script = /<pre class="all">(&amp; \{[^]*?)<\/pre>/.exec(text)[1].replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&');
    assert.match(script, /-Role "Application Calendars\.Read" -CustomResourceScope "Company desk calendars"/); assert.match(script, /MemberOfGroup -eq/); assert.match(script, /^& \{[^]*if \(-not \$Id\) \{ throw[^]*if \(-not \$Group\) \{ throw[^]*"Done\.[^\n]*\n\} finally [^\n]*\n\}$/, 'one block: after a fault it does not go on and does not say it is done'); assert.match(script, /-Name "Company desk calendars \$App" -App \$App/, 'the right of a new app is its own'); assert.match(text, /a group in the group does not count/); assert.doesNotMatch(script, /ReadWrite|Mail\.|Contacts|admin-consent|permission add/);
    w.net['graph.microsoft.com'] = async (url, init) => {
      const u = new URL(String(url)); if (!u.pathname.includes('/calendar/')) return graph(url, init); assert.equal(init.method ?? 'GET', 'GET'); assert.equal(init.headers.Authorization, 'Bearer office'); assert.equal(init.headers.Prefer, 'outlook.timezone="UTC"'); m.asked.push(u);
      if (m.busy) return Response.json({ error: { code: 'TooManyRequests' } }, { status: 429 });
      if (!m.group || decodeURIComponent(u.pathname) !== `/v1.0/users/${ROOM}/calendar/calendarView`) return Response.json({ error: { code: 'ErrorAccessDenied' } }, { status: 403 });
      const from = Number(u.searchParams.get('$skip') ?? 0), more = from + 2 < m.events.length; return Response.json({ value: m.events.slice(from, from + 2), ...(more ? { '@odata.nextLink': m.evil ? 'https://evil.example/v1.0/x' : `${u.origin}${u.pathname}?$skip=${from + 2}` } : {}) });
    };
    assert.match((await add(w, 'm365', 'not a mailbox')).text, /no calendar ID and no e-mail/); assert.match((await add(w, 'm365', ROOM)).text, /Is the mailbox in the group[^]*up to 2 hours/); m.group = true; assert.match((await add(w, 'm365', 'boss@acme.example')).text, /We cannot get to this calendar/); assert.equal((await add(w, 'm365', ` ${ROOM.toUpperCase()} `)).to, '/source?id=2');
    const e = (days, from, to, more) => ({ subject: 'Meeting', start: { dateTime: at(w, days, `T${from}:00.0000000`), timeZone: 'UTC' }, end: { dateTime: at(w, days, `T${to}:00.0000000`), timeZone: 'UTC' }, isAllDay: false, sensitivity: 'normal', showAs: 'busy', organizer: { emailAddress: { name: 'Jana Nova', address: 'jana@acme.example' } }, location: { displayName: 'Room 1' }, ...more });
    m.events = [e(1, '09:00', '10:00'), e(2, '09:00', '10:00', { sensitivity: 'personal' }), e(3, '00:00', '00:00', { isAllDay: true, end: { dateTime: at(w, 4, 'T00:00:00.0000000') }, showAs: 'oof' }), e(4, '09:00', '10:00', { isCancelled: true }), e(5, '09:00', '10:00', { showAs: 'workingElsewhere', organizer: null, location: { displayName: '' } })];
    assert.equal((await choose(w, ALL, 2)).sent.status, 303); await linked(w, ALL); assert.deepEqual(await read(w), [
      [at(w, 1, 'T09:00Z'), at(w, 1, 'T10:00Z'), 'Meeting', 'Room 1', 'Jana Nova', 'busy'], [at(w, 2, 'T09:00Z'), at(w, 2, 'T10:00Z'), '…', null, null, 'busy'], [at(w, 3), at(w, 3), 'Meeting', 'Room 1', 'Jana Nova', 'away'], [at(w, 5, 'T09:00Z'), at(w, 5, 'T10:00Z'), 'Meeting', null, null, 'elsewhere'],
    ]); assert.doesNotMatch(m.asked.at(0).searchParams.get('$select'), /body|attendees|onlineMeeting|attachments/i);
    m.evil = true; m.events.push(e(6, '09:00', '10:00')); await next(w); assert.equal((await read(w))[3]?.[2], 'Meeting', 'another address is not asked, the last data stay'); m.evil = false; m.busy = true; await next(w, 60); assert.equal((await read(w))[3]?.[2], 'Meeting', 'a limit is not a lost calendar'); m.busy = false; m.group = false; await next(w); assert.equal(await read(w), 'lost', 'taken out of the group');
  },
  'calendar: of a link into a meeting only the server stays, however it is written': async (w) => {
    const c = await withCalendar(w), t = (time) => ({ dateTime: at(w, 1, time) }); c.shared.set(ID, 'reader'); await start(w);
    const said = [['meet.example.com/abc-SECRET', 'meet.example.com'], ['us02.zoom.example/j/1?pwd=SECRET', 'us02.zoom.example'], ['(teams.example.com/l/19%3aSECRET)', '(teams.example.com'], ['zoommtg://zoom.example/join?pwd=SECRET', 'zoom.example'], ['HTTPS://ann:SECRET@ZOOM.example/j/1', 'ZOOM.example'], ['www.zoom.example/j/SECRET', 'www.zoom.example'], ['https://zoom.example/j/1\u200b?pwd=SECRET', 'zoom.example'], ['msteams:/l/meetup-join/SECRET', '…'], ['+420 123 456,,987654#', '+420 123 456'], ['Praha 1/2, hall 12.5/3', 'Praha 1/2, hall 12.5/3']];
    c.events = said.map(([location]) => ({ summary: location, location, start: t('T09:00:00Z'), end: t('T10:00:00Z') })); await add(w, 'google', ID); assert.equal((await choose(w, ALL)).sent.status, 303); await linked(w, ALL);
    assert.deepEqual((await read(w)).map((r) => [r[2], r[3]]), said.map(([, left]) => [left, left]));
    await add(w, 'google', ID.toUpperCase(), 'Again'); assert.equal(w.db.rows('SELECT * FROM sources').length, 1, 'the same calendar, so its mark holds');
  },
  'calendar: how far we look, whose answer counts, and a confidential event is a time too': async (w) => {
    const c = await withCalendar(w), t = (hour) => ({ dateTime: at(w, 1, `T${hour}:00:00Z`) }), e = (hour, more) => ({ summary: 'Board', location: 'Hall 1', start: t(hour), end: t(hour + 1), ...more }), me = (responseStatus, self = true) => ({ attendees: [{ self, responseStatus }] });
    c.shared.set(ID, 'reader'); await start(w); c.events = [e(10, { visibility: 'confidential' }), e(11, me('declined')), e(12, me('tentative')), e(13, me('needsAction')), e(14, me('declined', false))]; await add(w, 'google', ID); await choose(w, ['What', 'Where', 'Status']); await linked(w, ['What', 'Where', 'Status']);
    assert.deepEqual(await read(w), [['…', null, 'busy'], ['Board', 'Hall 1', 'free'], ['Board', 'Hall 1', 'tentative'], ['Board', 'Hall 1', 'busy'], ['Board', 'Hall 1', 'busy']]);
    const q = c.asked.at(-1), today = Date.parse(at(w, 0)); assert.deepEqual([(today - Date.parse(q.get('timeMin'))) / DAY, (Date.parse(q.get('timeMax')) - today) / DAY], [30, 180]);
  },
  'calendar: a limit of Google is not a lost calendar, a missing right is said as one': async (w) => {
    const c = await withCalendar(w); c.shared.set(ID, 'reader'); await start(w); c.events = [{ summary: 'Fair', start: { date: at(w, 1) }, end: { date: at(w, 2) } }]; await add(w, 'google', ID); await choose(w, ['What']); await linked(w, ['What']);
    for (const said of ['rateLimitExceeded', 'userRateLimitExceeded', 'quotaExceeded', 'dailyLimitExceeded']) { c.said = said; await next(w, 60); assert.deepEqual(await read(w), [['Fair']], `${said}: the last data stay`); }
    c.said = 'insufficientPermissions'; assert.match((await add(w, 'google', 'other@acme.example')).text, /Google did not let us in/); c.said = 'forbidden'; await next(w, 60); assert.equal(await read(w), 'lost');
  },
  'calendar: too much is said and names what it is': async (w) => {
    const c = await withCalendar(w); c.shared.set(ID, 'reader'); await start(w); await add(w, 'google', ID); c.events = Array.from({ length: 70 }, (_, i) => ({ summary: `E${i}`, start: { date: at(w, 1) }, end: { date: at(w, 2) } })); assert.match((await page(w, '/source?id=1')).text, /too much in the calendar/);
    c.size = 2500; c.events = Array.from({ length: 20_001 }, () => ({ start: { date: at(w, 1) }, end: { date: at(w, 2) } })); assert.match((await page(w, '/source?id=1')).text, /too much in the calendar/); c.events.pop(); assert.doesNotMatch((await page(w, '/source?id=1')).text, /too much in the calendar/);
  },
  'calendar: T122: the administrator reads the columns, the times and the free time in words; an app gets them as they are': async (w) => {
    const c = await withCalendar(w); c.shared.set(ID, 'reader'); await start(w); w.clock = Date.parse('2027-01-04T06:00:00Z'); const t = (time) => ({ dateTime: `2027-01-05T${time}` });
    c.events = [{ status: 'confirmed', summary: '<b>Steel</b>', location: 'Hall 2', start: t('08:00:00Z'), end: t('09:30:00Z') }, { status: 'confirmed', summary: 'Fair', transparency: 'transparent', start: { date: '2027-01-07' }, end: { date: '2027-01-09' } }];
    await add(w, 'google', ID); const { text } = await choose(w, ALL), table = /<table>[^]*?<\/table>/.exec(text)[0], cells = [...table.matchAll(/<td>([^]*?)<\/td>/g)].map((m) => m[1]);
    assert.deepEqual(cells.map((x) => x.replaceAll('\u202f', ' ')), ['From', 'To', 'What', 'Where', 'Made by', 'Free or busy', 'Jan 5, 2027, 9:00 AM', 'Jan 5, 2027, 10:30 AM', '&lt;b&gt;Steel&lt;/b&gt;', 'Hall 2', '', 'busy', 'Jan 7, 2027', 'Jan 8, 2027', 'Fair', '', '', 'free']);
    assert.match(text, /value="Status"[^>]*>Free or busy/, 'the box says it in words, what is sent stays'); await linked(w, ALL); assert.match((await page(w, '/links')).text, /From, To, What, Where, Made by, Free or busy/); assert.deepEqual((await read(w))[0], ['2027-01-05T08:00Z', '2027-01-05T09:30Z', '<b>Steel</b>', 'Hall 2', null, 'busy']);
    const as = async () => (await w.call(APP, 'read', 'Bookings')).at; await next(w); const before = await as(); await next(w, 30); assert.equal(Date.parse(await as()) - Date.parse(before), 30 * 60_000, 'unchanged is as fresh as our last look at it');
  },
  'calendar: T106: "the data are back" is said only to whoever heard that they were lost': async (w) => {
    const c = await withCalendar(w), told = () => w.db.rows("SELECT kind FROM notices WHERE kind LIKE 'source-%' ORDER BY id").map((r) => r.kind), one = { summary: 'Fair', start: { date: at(w, 1) }, end: { date: at(w, 2) } }; c.shared.set(ID, 'reader'); c.events = [one]; await start(w); await add(w, 'google', ID); await choose(w, ['What']);
    c.shared.clear(); await next(w); assert.deepEqual([w.db.rows('SELECT state FROM sources')[0].state, told()], ['lost', []], 'nobody read it, so nobody was told'); c.shared.set(ID, 'reader'); await linked(w, ['What']); await next(w); assert.deepEqual([await read(w), told()], [[['Fair']], []], 'nor does anybody hear that it is back');
    c.size = 2500; c.events = Array.from({ length: 20_001 }, () => one); await next(w); assert.equal(await read(w), 'broken'); c.events = [one]; await next(w); assert.deepEqual([await read(w), told()], [[['Fair']], ['source-lost', 'source-back']], 'too much was a loss too');
    c.shared.clear(); await next(w); c.shared.set(ID, 'reader'); await choose(w, ['What']); await next(w); assert.deepEqual([await read(w), told()], [[['Fair']], ['source-lost', 'source-back', 'source-lost']], 'the administrator put it right and knows it');
  },
  'calendar: T106: the page and the papers for IT speak the language of the administrator, an empty time breaks nothing': async (w) => {
    const { calendarValue } = await import(join(w.starters, 'web-internal-people/src/office/parts/calendars.mjs')); for (const none of ['', null]) assert.doesNotThrow(() => assert.equal(calendarValue((k) => k, 'en', 'Start', none), ''));
    const c = await withCalendar(w), t = (time) => ({ dateTime: at(w, 1, time) }), e = (more) => ({ summary: 'Fair', start: t('T09:00:00Z'), end: t('T10:00:00Z'), ...more }); c.shared.set(ID, 'reader'); c.events = [e(), e({ transparency: 'transparent' }), e({ status: 'tentative' }), e({ eventType: 'outOfOffice' })]; await start(w); await add(w, 'google', ID); await choose(w, ['Start', 'Status']); await linked(w, ['Start', 'Status']);
    for (const [lang, words, columns] of [['cs', ['obsazeno', 'volno', 'předběžně', 'pryč'], 'Od, Je volno?'], ['de', ['belegt', 'frei', 'vorläufig', 'abwesend'], 'Von, Frei oder belegt'], ['en', ['busy', 'free', 'tentative', 'away'], 'From, Free or busy']]) {
      const headers = { 'Accept-Language': lang }, { text } = await page(w, '/source?id=1', { headers }); for (const word of words) assert.ok(text.includes(`<td>${word}</td>`), `${lang} ${word}`);
      const paper = await (await w.admin({ action: 'papers' }, { path: '/papers', headers })).text(); assert.ok(paper.includes(`Bookings: ${columns}</li>`), `${lang}: ${/[^>]*Bookings[^<]*/.exec(paper)?.[0]}`);
    }
  },
  'calendar: T144: "the data are back" belongs to one source, not to everything of that name': async (w) => {
    const c = await withCalendar(w), NEXT = 'c_9876@group.calendar.google.com', told = () => w.db.rows("SELECT kind FROM notices WHERE kind LIKE 'source-%' ORDER BY id").map((r) => r.kind), one = { summary: 'Fair', start: { date: at(w, 1) }, end: { date: at(w, 2) } }, both = [ID, NEXT].forEach.bind([ID, NEXT]);
    both((x) => c.shared.set(x, 'reader')); c.events = [one]; await start(w); await add(w, 'google', ID); await choose(w, ['What']); await linked(w, ['What']); c.shared.delete(ID); await next(w); assert.deepEqual(told(), ['source-lost']);
    const second = async () => { await change(w, '/links', { action: 'source-remove', id: w.db.rows('SELECT MAX(id) AS id FROM sources')[0].id }); c.shared.set(NEXT, 'reader'); await add(w, 'google', NEXT); const [{ id }] = w.db.rows('SELECT id FROM sources'); await choose(w, ['What'], id); c.shared.delete(NEXT); await next(w); c.shared.set(NEXT, 'reader'); const [set] = w.db.rows('SELECT id FROM sets'); await linked(w, ['What'], set.id); await next(w); assert.deepEqual(await read(w), [['Fair']]); };
    await second(); assert.deepEqual(told(), ['source-lost'], 'another calendar of the same name: nobody heard that this one was lost');
    const old = () => w.db.sqlite.exec("UPDATE notices SET facts = json_remove(facts, '$.id')"); old(); await second(); assert.deepEqual(told(), ['source-lost'], 'nor by a notice from before, which knows only the name');
    c.shared.delete(NEXT); await next(w); assert.deepEqual(told(), ['source-lost', 'source-lost']); old(); c.shared.set(NEXT, 'reader'); await next(w); assert.deepEqual(told(), ['source-lost', 'source-lost', 'source-back'], 'a loss told before the change still gets its answer'); assert.match((await page(w, '/')).text, /We read &quot;Bookings&quot; again/);
  },
};

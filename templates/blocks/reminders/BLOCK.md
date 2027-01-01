---
id: reminders
version: 3
profiles: web-pwa, web-auth
when: People must not forget a date, a deadline or a repeating task.
asks.cs: Stačí upozornění po otevření appky a záznam v kalendáři, nebo má zpráva přijít sama i se zavřenou appkou?
asks.en: Is a notice when the app is opened plus a calendar entry enough, or must a message arrive by itself while the app is closed?
asks.de: Reicht ein Hinweis beim Öffnen der App plus ein Kalendereintrag, oder soll bei geschlossener App von selbst eine Nachricht kommen?
---
# Reminders without a server

## What a web app without a server cannot do
It cannot reliably notify anyone while it is closed: timers stop, and web push needs a server that sends it. Tell the person this
in plain words before building. If a message must arrive by itself, that needs a server: a separate decision, not part of this block.
A project that already has a server (sign-in, backend) can have the server send the message by itself: plan that as separate work.
An internal app of the company behind its lock and list of people: when `.teamwain/blocks/index.json` has a block for an overview that comes by itself, open that one.

## Steps
1. In the app: on opening and on return to the tab, show what is overdue and what is due soon, with "done" and "later".
2. Offer "Add to calendar": download a `.ics` file; the calendar of the phone then does the reminding.
3. The file: `BEGIN:VCALENDAR`, `VERSION:2.0`, `PRODID`, one `VEVENT` with `UID` (stable per record), `DTSTAMP`, `DTSTART`,
   `SUMMARY`, and a `VALARM` (`ACTION:DISPLAY`, `DESCRIPTION`, `TRIGGER`). A timed entry: `TRIGGER:-PT1H`.
   An all-day entry needs its own trigger, `TRIGGER:PT8H` = 8:00 on that day (`-PT1H` would ring at 23:00 the day before).
4. Lines end with CRLF and are folded at 75 bytes; escape `\`, `;`, `,` and new lines in texts.
5. Date without a time: `DTSTART;VALUE=DATE:YYYYMMDD`. A one-off moment: UTC with `Z`. A repeating time (`RRULE`): local time
   without `Z` (or with `TZID` and a `VTIMEZONE`), because a UTC time moves by an hour when the clocks change.
6. Say that the calendar entry does not follow later changes in the app, and a second download may create a duplicate.

## Common mistakes
- `setTimeout` or `Notification` presented as a reminder that works with the app closed.
- A day shifted by converting a plain date to UTC.
- Relying on the alarm: some calendars ignore it on import and use their own default. Ask the person to check it.

## Test
- The file text: CRLF, escaping, folding with accented letters, all-day date unchanged across time zones.
- A repeating reminder keeps its local hour before and after the clock change (no `Z` on its `DTSTART`); an all-day one has `TRIGGER:PT8H`.
- Overdue and due-soon lists with a fixed "now".
- Open the downloaded file on a real phone and see the entry with its alarm.

## Never
- Promise delivery the app cannot make, above all for medicine, safety or legal deadlines: say the calendar or another tool must carry it.
- Put private details into the calendar title without the person knowing: calendars are often shared.

// Calendars on the page Connections (T116, #1255): how one is connected from Google and from Microsoft 365. What is read of it is in ../calendar.mjs, the columns are confirmed and the apps allowed as with everything else (links.mjs).
import { CALENDAR_COLUMNS, CALENDAR_DAYS, GROUP, calendarScript, googleCalendarId, mailbox, tryCalendar } from '../calendar.mjs';
import { setting } from '../data.mjs';
import { googleToken } from '../google.mjs';
import { officeToken } from '../microsoft.mjs';
import { remember } from '../sources.mjs';
import { button, esc, field, form, when } from '../ui.mjs';

/** Joined to the words of the page (links.mjs). */
export const CALENDAR_WORDS = {
  calendar: ['Připojit kalendář', 'Connect a calendar', 'Kalender verbinden'],
  calendarNote: [`Události ${CALENDAR_DAYS.back} dní zpět a ${CALENDAR_DAYS.ahead} dní dopředu: kdy, co, kde a kdo je založil. Popis, pozvané lidi, přílohy ani odkaz do schůzky nečteme. U soukromých událostí uvidí appka jen čas.`, `Events ${CALENDAR_DAYS.back} days back and ${CALENDAR_DAYS.ahead} days ahead: when, what, where and who made them. We do not read the description, who is invited, attachments or the link into a meeting. Of private events an app sees only the time.`, `Termine ${CALENDAR_DAYS.back} Tage zurück und ${CALENDAR_DAYS.ahead} Tage voraus: wann, was, wo und wer sie angelegt hat. Beschreibung, eingeladene Personen, Anhänge und den Link zur Besprechung lesen wir nicht. Von privaten Terminen sieht eine App nur die Zeit.`],
  calendarName: ['Jak mu budeme říkat', 'What we will call it', 'Wie wir ihn nennen'],
  googleCalendar: ['ID kalendáře (v Googlu: Nastavení kalendáře, Integrace kalendáře)', 'Calendar ID (in Google: Settings of the calendar, Integrate calendar)', 'Kalender-ID (in Google: Einstellungen des Kalenders, Kalender integrieren)'],
  googleCalendarFirst: ['Nejdřív ho v Googlu nasdílejte s adresou {address} a vyberte „Zobrazit podrobnosti událostí“. Nejde to? Správce Googlu musí povolit sdílení kalendářů mimo firmu.', 'First share it in Google with {address} and choose "See all event details". It does not work? The administrator of Google has to allow sharing calendars outside the company.', 'Teilen Sie ihn zuerst in Google mit {address} und wählen Sie „Alle Termindetails anzeigen“. Es geht nicht? Der Google-Administrator muss das Teilen von Kalendern außerhalb der Firma erlauben.'],
  m365Calendar: ['E-mail schránky (člověk, místnost nebo sdílená schránka)', 'E-mail of the mailbox (a person, a room or a shared one)', 'E-Mail des Postfachs (Person, Raum oder freigegebenes Postfach)'],
  m365CalendarFirst: [`Správce Microsoft 365 jednou vloží tenhle text na shell.azure.com (vybere PowerShell). Vznikne skupina „${GROUP}“ a my uvidíme jen kalendáře schránek, které do ní přidá. Přidávat je potřeba rovnou schránky, skupina ve skupině neplatí. Teď v ní není nikdo.`, `The administrator of Microsoft 365 pastes this text once at shell.azure.com (choosing PowerShell). It makes the group "${GROUP}" and we see only calendars of the mailboxes added to it. Add the mailboxes themselves, a group in the group does not count. There is nobody in it now.`, `Der Microsoft-365-Administrator fügt diesen Text einmal auf shell.azure.com ein (PowerShell wählen). Es entsteht die Gruppe „${GROUP}“, und wir sehen nur Kalender der Postfächer, die er hinzufügt. Fügen Sie die Postfächer selbst hinzu, eine Gruppe in der Gruppe zählt nicht. Jetzt ist niemand darin.`],
  calendarBad: ['Tohle není ID kalendáře ani e-mail schránky.', 'This is no calendar ID and no e-mail of a mailbox.', 'Das ist weder eine Kalender-ID noch die E-Mail eines Postfachs.'],
  calendarLostGoogle: ['K tomuhle kalendáři se nedostaneme. Nasdílejte ho v Googlu s adresou {address} a zkuste to znovu.', 'We cannot get to this calendar. Share it in Google with {address} and try again.', 'Auf diesen Kalender haben wir keinen Zugriff. Teilen Sie ihn in Google mit {address} und versuchen Sie es erneut.'],
  calendarLostM365: [`K tomuhle kalendáři se nedostaneme. Je schránka ve skupině „${GROUP}“? Po přidání to Microsoftu trvá až 2 hodiny.`, `We cannot get to this calendar. Is the mailbox in the group "${GROUP}"? After it is added Microsoft needs up to 2 hours.`, `Auf diesen Kalender haben wir keinen Zugriff. Ist das Postfach in der Gruppe „${GROUP}“? Nach dem Hinzufügen braucht Microsoft bis zu 2 Stunden.`],
  calendarHalf: ['Kalendář s námi sdílí jen to, kdy je volno. V Googlu u adresy {address} vyberte „Zobrazit podrobnosti událostí“.', 'The calendar shares with us only when it is free. In Google choose "See all event details" for {address}.', 'Der Kalender teilt mit uns nur, wann er frei ist. Wählen Sie in Google für {address} „Alle Termindetails anzeigen“.'],
  calendarOff: ['Google má v projektu firmy vypnuté kalendáře. Správce Googlu otevře tuhle adresu, dá Enable a zkusí to za pár minut znovu: {link}', 'Calendars are switched off in the Google project of the company. The administrator of Google opens this address, presses Enable and tries again in a few minutes: {link}', 'Kalender sind im Google-Projekt der Firma ausgeschaltet. Der Google-Administrator öffnet diese Adresse, klickt auf Enable und versucht es nach einigen Minuten erneut: {link}'],
  'cal-Start': ['Od', 'From', 'Von'], 'cal-End': ['Do', 'To', 'Bis'], 'cal-What': ['Co', 'What', 'Was'], 'cal-Where': ['Kde', 'Where', 'Wo'], 'cal-Who': ['Kdo to založil', 'Made by', 'Angelegt von'], 'cal-Status': ['Je volno?', 'Free or busy', 'Frei oder belegt'],
  'cal-busy': ['obsazeno', 'busy', 'belegt'], 'cal-free': ['volno', 'free', 'frei'], 'cal-tentative': ['předběžně', 'tentative', 'vorläufig'], 'cal-away': ['pryč', 'away', 'abwesend'], 'cal-elsewhere': ['pracuje jinde', 'working elsewhere', 'arbeitet anderswo'],
  calendarWho: ['„Kdo to založil“ je jméno toho, kdo událost založil. Zaškrtněte ho, jen když ho appka opravdu potřebuje. V názvech událostí můžou být jména lidí nebo citlivé věci, třeba „lékař“ nebo heslo ke schůzce. Projděte si je.', '"Made by" is the name of whoever made the event. Tick it only when the app really needs it. Names of events may hold names of people or sensitive things, such as "doctor" or the password of a meeting. Look through them.', '„Angelegt von“ ist der Name der Person, die den Termin angelegt hat. Wählen Sie es nur, wenn die App es wirklich braucht. In den Namen der Termine können Namen von Personen oder Sensibles stehen, etwa „Arzt“ oder das Passwort einer Besprechung. Sehen Sie sie durch.'],
  'many-calendar': ['V kalendáři je toho moc, nepřečteme ho celý. Připojte menší.', 'There is too much in the calendar, we cannot read the whole of it. Connect a smaller one.', 'Im Kalender ist zu viel, wir können ihn nicht ganz lesen. Verbinden Sie einen kleineren.'],
};
/** The name of a column and a value of it for people. An app gets both as they are: it is written against them, whatever language the company speaks. */
export const calendarColumn = (t, c) => (CALENDAR_COLUMNS.includes(c) ? t(`cal-${c}`) : c);
export function calendarValue(t, lang, column, value) {
  if (value === null) return '';
  if (column === 'Status') return Object.hasOwn(CALENDAR_WORDS, `cal-${value}`) ? t(`cal-${value}`) : value;
  if (column !== 'Start' && column !== 'End') return value;
  return /Z$/.test(value) ? when(value, lang) : new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`));
}
export const isCalendar = (f) => f.what === 'list' && ['google', 'm365'].includes(f.kind) && JSON.parse(f.place).calendar !== undefined;

const SUITE = { google: { key: googleToken, idIn: googleCalendarId, lost: 'calendarLostGoogle' }, m365: { key: officeToken, idIn: mailbox, lost: 'calendarLostM365' } };
/** The folded form under Google or Microsoft. `copyable` = a text for a terminal (links.mjs). */
export const calendarForm = (t, kind, conf, copyable) => `<details><summary>${esc(t('calendar'))}</summary><p>${esc(t('calendarNote'))}</p>${kind === 'google' ? `<p>${esc(t('googleCalendarFirst', { address: conf.address }))}</p>` : `<p>${esc(t('m365CalendarFirst'))}</p>${copyable(t, calendarScript(conf))}`}${form(`${kind}-calendar`, {}, field(t(`${kind}Calendar`), 'calendar', { max: 500, required: true }) + field(t('calendarName'), 'name', { max: 60, required: true }) + button(t('connect'), { main: true }))}</details>`;
const connect = (kind) => ({ run: async (ctx, f, t) => {
  const { key, idIn, lost } = SUITE[kind], conf = await setting(ctx.db, kind), calendar = idIn(f.get('calendar')), name = String(f.get('name') ?? '').normalize('NFC').replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim();
  if (!conf || !calendar) return t('calendarBad'); if (!name || name.length > 60) return 'invalid';
  try { await tryCalendar(ctx, kind, await key(ctx, conf), calendar); } catch (e) {
    if (e.name !== 'Outside') throw e;
    const said = { lost, half: 'calendarHalf', off: 'calendarOff', refused: kind === 'google' ? 'googleRefused' : 'refused', setup: 'noAddress' }[e.why] ?? 'later';
    return t(said, { address: conf.address, link: `https://console.cloud.google.com/apis/library/calendar-json.googleapis.com?project=${conf.number}` });
  }
  return { go: await remember(ctx, kind, { what: 'list', name, sheet: '', place: { calendar } }) };
} });
export const CALENDAR_ACTIONS = { 'google-calendar': connect('google'), 'm365-calendar': connect('m365') };

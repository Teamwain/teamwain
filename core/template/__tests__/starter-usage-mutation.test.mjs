// T134 (#1290): every safeguard of counting the use of the apps is switched off in a copy of the template and the named scenario must fail.
import { switchedOff } from './internal-mutate.mjs';
import { GROWN_SCENARIOS } from './office-grown.mjs';
import { USAGE_SCENARIOS } from './office-usage.mjs';

const [OFF, COUNT, SECRET, FEW, SMALL, MONTH, FAILS, OLD, SIGN, DESK, CLOCKS, OFFER, GAP, AFTER, KEPT, MOVED] = Object.keys(USAGE_SCENARIOS);
const SRC = 'web-internal-people/src/', GATE = `${SRC}usage.mjs`, PART = `${SRC}office/parts/usage.mjs`, KEEP = `${SRC}retention.mjs`, PAPERS = `${SRC}office/parts/papers.mjs`, TABLES = 'web-internal-people/migrations/0014_usage.sql';

switchedOff([
  ['the e-mail is not stored', GATE, 'whenOn(db, now, () => write(db, day, aud),', "whenOn(db, now, async () => { await write(db, day, aud); await db.prepare('UPDATE usage_alive SET day = ?').bind(email).run(); await db.prepare('INSERT INTO usage_alive (day) VALUES (?)').bind(email).run(); },", SECRET],
  ['nor in the log', GATE, "event: 'usage-not-written' }", "event: 'usage-not-written', who: String(undo) + '@' }", FAILS],
  ['no hour next to a number', TABLES, '  opens INTEGER NOT NULL CHECK (opens > 0),\n', "  opens INTEGER NOT NULL CHECK (opens > 0),\n  at TEXT DEFAULT (datetime('now')),\n", SECRET],
  ['off from the start', GATE, " AND json_extract(value, '$.on') = 1", '', OFF], ['only an administrator reads that it is off', PART, 'if (!on) return { title', 'if (false) return { title', OFF],
  ['one opening until a pause', GATE, 'before === undefined || now - before >= PAUSE_MS', 'true', COUNT], ['a new day counts anew', GATE, 'key = `${day} ${aud} ${email}`', 'key = `${aud} ${email}`', COUNT],
  ['no number below five', GATE, ' AND ${ALLOWED} >= ${MIN_PEOPLE}', '', FEW], ['a small company has few people in every app', GATE, ' AND ${ALLOWED} >= ${MIN_PEOPLE}', '', SMALL], ['five are five', GATE, 'MIN_PEOPLE = 5', 'MIN_PEOPLE = 4', FEW],
  ['a month, no day', GATE, '.bind(monthOf(day), aud)', '.bind(day, aud)', FEW], ['the page asks how many may enter now', PART, 'small = r.allowed < MIN_PEOPLE', 'small = false', FEW], ['the file too', PART, 'opens: small ? null : r.opens', 'opens: r.opens', FEW],
  ['the end of the month, not its start', PART, 'month && sooner(endOf(month), today)', 'month && `${month}-01`', MONTH], ['the start of the month for the first 30 days', PART, 'age - most >= IDLE_DAYS', 'age - ago >= IDLE_DAYS', MONTH],
  ['no number without a day', PART, 'exact: !small && known', 'exact: !small && ago === most', MONTH],
  ['a failure is tried again', GATE, '() => seen.delete(key)));', '() => {}));', FAILS], ['with a pause', GATE, 'if (within(failedAt, now, REST_MS)) return;', '', FAILS], ['the app does not wait', `${SRC}gate.mjs`, 'if (success) countOpening(this.ctx,', 'if (success) await ((ctx, ...rest) => { let work; countOpening({ waitUntil: (x) => { work = x; } }, ...rest); return Promise.race([work, new Promise((_, no) => { setTimeout(no, 50, new Error("waited")); })]); })(this.ctx,', FAILS],
  ['the papers without the tables', PAPERS, 'await hasUse(db) && ', '', OLD], ['the pages without the tables', PART, "  if (!await hasUse(db)) return { ready: false, on: false, apps: new Map() };\n", '', OLD], ['settings alone are asked first', GATE, "SELECT 1 AS yes FROM settings WHERE key = 'usage'", "SELECT 1 AS yes FROM settings LEFT JOIN usage_alive ON 0 WHERE key = 'usage'", OLD],
  ['a sign at most once an hour', GATE, 'within(aliveAt, now, ALIVE_MS) || ', '', SIGN], ['no sign when it is off', PART, "|| (await setting(db, 'usage'))?.on !== true", '', SIGN], ['the copies go first', `${SRC}office/parts/index.mjs`, 'backups, usage,', 'usage, backups,', SIGN],
  ['the desk is no app', GATE, "a.aud = ? AND a.aud <> COALESCE((SELECT json_extract(value, '$') FROM settings WHERE key = 'desk_aud'), '')", 'a.aud = ?', DESK],
  ['the zone of the company', GATE, "'Europe/Prague'", "'UTC'", CLOCKS], ['days of the calendar', PART, 'Math.round((Date.parse(to)', 'Math.floor((Date.parse(to) - 1', CLOCKS],
  ['30 days without an opening', PART, 'rested = ago === null || ago >= IDLE_DAYS', 'rested = ago === null || ago >= IDLE_DAYS - 1', OFFER], ['counted long enough', PART, 'between(cfg.since, today) >= IDLE_DAYS', 'true', OFFER], ['a new app gets its time', PART, 'rested && age >= IDLE_DAYS', 'rested', OFFER], ['one started again too', PART, ' && ageOf(r.started) >= IDLE_DAYS', '', OFFER], ['a stopped one is not offered', PART, "a.state === 'running' && sure", 'sure', OFFER], ['nothing from any app is no proof', PART, ' && list.some((a) => { const { ago } = lastOf(a); return ago !== null && ago < IDLE_DAYS; })', '', OFFER],
  ['no opening at all is no proof', PART, 'sure && ago !== null && rested', 'sure && rested', OFFER],
  ['a gap is no proof', PART, ' && longestGap(signs, back) <= GAP_DAYS', '', GAP], ['the last days too', PART, 'for (let n = 1; n <= IDLE_DAYS', 'for (let n = 4; n <= IDLE_DAYS', GAP], ['and the first ones', PART, 'n <= IDLE_DAYS; n += 1) { now', 'n < IDLE_DAYS; n += 1) { now', GAP],
  ['used after 30 days, not in the first ones', PART, ' && age - most >= IDLE_DAYS', '', AFTER], ['a young app is not in the sum', PART, "a.state === 'waiting' || age < IDLE_DAYS ? null", "a.state === 'waiting' ? null", AFTER], ['a stopped app is not in use', PART, "a.state === 'stopped' ? 'unused' : ", '', AFTER], ['an app goes with its numbers', TABLES, '  aud TEXT NOT NULL REFERENCES apps (aud) ON DELETE CASCADE,\n  opens', '  aud TEXT NOT NULL,\n  opens', AFTER],
  ['numbers do not stay for ever', KEEP, "db.prepare('DELETE FROM usage WHERE day < ?').bind(day(USAGE_DAYS)), ", '', KEPT], ['400 days', KEEP, 'USAGE_DAYS = 400', 'USAGE_DAYS = 401', KEPT], ['a month goes too', KEEP, ", db.prepare('DELETE FROM usage_months WHERE month <= ?').bind(monthOf(day(USAGE_DAYS)))", '', KEPT], ['a month not longer than 400 days', KEEP, 'WHERE month <= ?', 'WHERE month < ?', KEPT], ['the numbers are read app by app', TABLES, 'PRIMARY KEY (aud, day)', 'PRIMARY KEY (day, aud)', MOVED], ['the papers say it', PAPERS, "t(f.counted ? 'keepUsage' : 'usageOff'", "t('usageOff'", KEPT],
], USAGE_SCENARIOS);

const [G_DAYS, G_LEFT, G_FEW, G_NONE, G_OFF, G_SWITCH, G_KEEP, G_STORED, G_OWNER] = Object.keys(GROWN_SCENARIOS), OWN = `${SRC}office/parts/owners.mjs`;
switchedOff([
  ['12 days', PART, 'days: 12', 'days: 11', G_DAYS], ['not 13', PART, 'days: 12', 'days: 13', G_DAYS], ['20 working days', PART, 'of: 20', 'of: 21', G_DAYS], ['three openings', PART, 'opens: 3', 'opens: 2', G_DAYS], ['today is not over', PART, 'let n = 1; n <= GROWN.back', 'let n = 0; n <= GROWN.back', G_DAYS],
  ['a weekend is left out', PART, '![0, 6].includes(at.getUTCDay()) && ', '', G_LEFT], ['a day without a sign too', PART, ' && (signs.has(day) || opens.has(day))', '', G_LEFT], ['an opening is a sign', PART, '(signs.has(day) || opens.has(day))', 'signs.has(day)', G_LEFT], ['all twenty days are known', PART, 'days.length === GROWN.of && ', '', G_LEFT], ['not from long ago', PART, 'back: 42', 'back: 90', G_LEFT],
  ['four people are not judged', PART, 'allowed >= MIN_PEOPLE && ', '', G_FEW],
  ['a new app', PART, ' && day > added', '', G_NONE], ['counted for a short time', PART, 'day > since && ', '', G_NONE], ['only one that runs', PART, "a.level === 'tool' && a.state === 'running'", "a.level === 'tool'", G_NONE],
  ['nothing while counting is off', PART, 'cfg?.on === true ? (await allApps', 'cfg ? (await allApps', G_OFF], ['an older database', PART, '!helpers.length || !await hasUse(db)', '!helpers.length', G_OFF],
  ['an old page', PART, "if ((await oneApp(db, aud))?.level !== 'tool') return null;", '', G_SWITCH], ['only the two answers', PART, "!['normal', 'tool'].includes(to)", 'false', G_SWITCH],
  ['90 days', PART, 'rest: 90', 'rest: 88', G_KEEP], ['not for ever', PART, 'rest: 90', 'rest: 900', G_KEEP], ['this app only', PART, " AND h.app = a.name AND h.at > ?", ' AND h.at > ?', G_KEEP], ['this one of the name', PART, " AND h.at >= COALESCE(s.at, '')", '', G_KEEP],
  ['only an administrator answers', PART, " AND EXISTS (SELECT 1 FROM people WHERE email = ? AND role = 'admin')\")", " AND ? <> ''\")", G_STORED],
  ['an app with an owner', PART, 'owners !== null && !owners.get(aud)?.owner', 'true', G_OWNER], ['the way to the choice', OWN, '<div id="owner">', '<div>', G_OWNER],
], GROWN_SCENARIOS);

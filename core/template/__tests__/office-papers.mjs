// T103h (#1203): the file for IT and a lawyer says what is really set up, and does not pretend.
import assert from 'node:assert/strict';
import { APP, APP2, JANA, OWNER } from './internal-helpers.mjs';
import { EN, change } from './office-base.mjs';

const read = async (w, lang = 'en') => { const res = await w.admin({ action: 'papers' }, { path: '/papers', headers: { ...EN, 'Accept-Language': lang } }); assert.equal(res.status, 200); assert.match(res.headers.get('Content-Disposition'), /attachment/); return res.text(); };
export const PAPER_SCENARIOS = {
  'papers: made from what is set up, in every language, unknown stays unknown': async (w) => {
    await w.seed();
    await change(w, `/app?id=${APP}`, { action: 'card', aud: APP, about: 'Offers <b>', url: '', repo: '', sensitive: 'yes' });
    w.db.sqlite.prepare("UPDATE cards SET owner = 'Eva from sales'").run(); assert.match(await read(w), /Eva from sales \(no administrator has confirmed it yet\)/);
    await change(w, `/app?id=${APP}`, { action: 'owners', aud: APP, owner: OWNER, deputy: '', was: '' });
    await change(w, `/app?id=${APP}`, { action: 'owners', aud: APP, owner: '', deputy: '', was: JSON.stringify([OWNER, null, 0]) }); let text = await read(w);
    assert.match(text, /Faktury<\/td><td>[^/]*<\/td><td>not known/, 'the text from before does not come back'); await change(w, `/app?id=${APP}`, { action: 'owners', aud: APP, owner: OWNER, deputy: '', was: '[null,null,0]' }); text = await read(w);
    assert.match(text, /Faktury<\/td><td>Offers &lt;b&gt;<\/td><td>owner@acme\.example<\/td><td>1<\/td><td>yes<\/td><td>not known/);
    assert.match(text, /Sklad<\/td><td>not known<\/td><td>not known<\/td><td>0<\/td><td>no/);
    assert.match(text, /AI while the apps run: off/);
    assert.match(text, /ISO 27001 or SOC 2\?<\/td><td>No\./);
    assert.match(text, /An independent security test has not been done yet/);
    assert.ok(!text.includes(JANA) && !text.includes('Microsoft 365:'), 'names of colleagues are not needed');
    await w.call(APP2, 'publish', 'Stock', { columns: ['Item'] }); await w.call(APP, 'ask', 'Sklad: Stock');
    await change(w, '/links', [['action', 'link-allow'], ['aud', APP], ['set', '1'], ['column', 'Item']]);
    w.db.sqlite.prepare("INSERT INTO settings VALUES ('ai', ?, 'x', 'x')").run(JSON.stringify({ provider: 'anthropic', model: 'm' })); w.db.sqlite.prepare('INSERT INTO ai_apps (aud, allowed, monthly) VALUES (?, 1, 10)').run(APP);
    text = await read(w);
    assert.match(text, /Faktury reads Sklad: Stock: Item/); assert.match(text, /api\.anthropic\.com: questions to the AI[^<]*\(Faktury\)/);
    const FILE = "INSERT INTO sources (kind, what, name, place, at, actor) VALUES (?, 'files', ?, '{}', 'x', 'x')"; assert.match(text, /directly with everybody who is switched on here now: Cloudflare, api\.anthropic\.com\./); w.db.sqlite.prepare(FILE).run('google', 'G'); text = await read(w); assert.match(text, /Google: we only read what an administrator connected[^<]*\(1\)/); assert.match(text, /on here now: Cloudflare, api\.anthropic\.com, Google\./); assert.ok(!text.includes('Microsoft')); w.db.sqlite.prepare(FILE).run('m365', 'M'); assert.match(await read(w), /anthropic\.com, Microsoft, Google\./); assert.match(text, /the app opens whole files of the connected folder/);
    for (const kind of ['notion', 'slack', 'dropbox']) w.db.sqlite.prepare(FILE).run(kind, kind); text = await read(w); for (const says of [/Notion: we only read pages and databases[^<]*\(1\)/, /Slack: we only read channels[^<]*never private messages \(1\)/, /Dropbox: we only read one folder[^<]*\(1\)/, /Microsoft, Google, Dropbox\.|Slack, Notion, Microsoft, Google, Dropbox\./]) assert.match(text, says);
    assert.doesNotMatch(text, /Started with sensitive data/, 'no row, no heading'); w.db.sqlite.prepare("INSERT INTO history (at, actor, action, person, app) VALUES ('2026-12-20T08:00:00.000Z', ?, 'start-why', ?, 'Faktury')").run(OWNER, '<b>Pay day</b> is near');
    assert.match(await read(w), /Started with sensitive data although something was missing[^]*Faktury<\/td><td>Dec 20, 2026[^<]*<\/td><td>owner@acme\.example<\/td><td>&lt;b&gt;Pay day&lt;\/b&gt; is near/);
    for (const lang of ['cs', 'de']) assert.doesNotMatch(await read(w, lang), /undefined|\{\w+\}|safe|bezpečn(?!ostní test)|sicher(?!ung|heitstest)/, lang);
    assert.equal((await w.admin({ action: 'papers' }, { path: '/papers', email: JANA })).status, 403);
  },
};

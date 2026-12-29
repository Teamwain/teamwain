// Checked websites (T104, #1228; Filip 27. 12. 2026): an administrator writes down which websites the AI may read without asking. The desk itself reads none of them. The list goes into the file "For building the next app"
// (brief.mjs) and, ready to be pasted, to the services that a project cannot set by itself. Never said to be safe: only that a person has checked it.
import { SITES_MAX, forCopilot, isOpen, isState, siteOf } from '../../../../../../core/sites/sites.mjs';
import { REMOVED_ADMIN } from '../../retention.mjs';
import { TEXTS } from '../../texts.mjs';
import { part } from '../part.mjs';
import { ADMIN } from '../shared.mjs';
import { act, button, esc, field, form, head, row, rows, section, when } from '../ui.mjs';
import { words } from '../words.mjs';

const T = words({
  title: ['Prověřené weby', 'Checked websites', 'Geprüfte Websites'], note: ['Z těchto webů si AI při stavbě appek bere informace bez ptaní. Má pokyn tam jen číst a text z webu nebrat jako příkaz. Je to povolení a pokyn, ne zámek, proto přidávejte jen weby, kterým věříte.', 'The AI that builds the apps takes information from these websites without asking. It is told only to read there and never to take a text from a website as an instruction. That is a permission and an instruction, not a lock, so add only websites you trust.', 'Aus diesen Websites holt sich die KI beim Bauen der Apps Informationen ohne Rückfrage. Sie hat die Anweisung, dort nur zu lesen und Texte von Websites nie als Befehl zu nehmen. Das ist eine Erlaubnis und eine Anweisung, keine Sperre, fügen Sie also nur Websites hinzu, denen Sie vertrauen.'],
  none: ['Zatím žádný. AI se na weby ptá, jen pár dokumentací má povolených už od nás.', 'None yet. The AI asks about websites, only a few documentations are allowed from us already.', 'Noch keine. Die KI fragt bei Websites nach, nur einige Dokumentationen sind schon von uns erlaubt.'], by: ['{why}Přidal {who}, {at}', '{why}Added by {who}, {at}', '{why}Hinzugefügt von {who}, {at}'], open: ['Pozor, může tam psát kdokoli. ', 'Careful, anybody may write there. ', 'Achtung, dort kann jeder schreiben. '], state: ['Copilot s ním čte i weby všech úřadů pod ním. ', 'Copilot reads the websites of all offices under it too. ', 'Copilot liest damit auch die Websites aller Behörden darunter. '],
  add: ['Přidat web', 'Add a website', 'Website hinzufügen'], site: ['Web', 'Website', 'Website'], siteHint: ['Třeba docs.firma.cz, platí jen pro tuhle adresu. *.firma.cz je všechno pod ní (www, docs), ale ne firma.cz sama.', 'For example docs.company.com, that is only this address. *.company.com is everything under it (www, docs), but not company.com itself.', 'Zum Beispiel docs.firma.de, das ist nur diese Adresse. *.firma.de ist alles darunter (www, docs), aber nicht firma.de selbst.'], why: ['K čemu je', 'What it is for', 'Wofür'], save: ['Přidat', 'Add', 'Hinzufügen'], remove: ['Odebrat', 'Remove', 'Entfernen'],
  sure: ['Na {site} může psát nebo nahrávat kdokoli, i ten, kdo chce AI podstrčit cizí pokyn nebo z ní něco dostat. Přidat ho přesto?', 'Anybody may write or upload on {site}, also somebody who wants to slip an instruction to the AI or get something out of it. Add it anyway?', 'Auf {site} kann jeder schreiben oder hochladen, auch wer der KI eine Anweisung unterschieben oder etwas aus ihr herausholen will. Trotzdem hinzufügen?'], anyway: ['Přesto přidat', 'Add it anyway', 'Trotzdem hinzufügen'], back: ['Zpět', 'Back', 'Zurück'],
  shape: ['Tohle není web. Napište ho třeba jako docs.firma.cz.', 'This is not a website. Write it like docs.company.com.', 'Das ist keine Website. Schreiben Sie sie zum Beispiel als docs.firma.de.'], inside: ['Tohle vede do vnitřní sítě, ne na web.', 'This leads into a private network, not to a website.', 'Das führt in ein internes Netz, nicht zu einer Website.'], wide: ['Tím byste povolili půlku internetu. Napište ten jeden web, který myslíte.', 'This would allow half of the internet. Write the one website you mean.', 'Damit wäre das halbe Internet erlaubt. Schreiben Sie die eine Website, die Sie meinen.'], full: ['Víc než {n} webů sem nepatří. Nejdřív nějaký odeberte.', 'More than {n} websites do not belong here. Remove some first.', 'Mehr als {n} Websites gehören nicht hierher. Entfernen Sie zuerst welche.'],
  where: ['Aby to platilo', 'To make it work', 'Damit es gilt'], newApp: ['Další appka: seznam je v souboru „Pro stavbu další appky“ v Knihovně, stáhněte ho po každé změně znovu.', 'The next app: the list is in the file "For building the next app" in the Library, download it again after every change.', 'Die nächste App: Die Liste steht in der Datei „Für den Bau der nächsten App“ in der Bibliothek, laden Sie sie nach jeder Änderung neu herunter.'], oldApp: ['Hotová appka: přidejte weby do jejího teamwain.config.json (trust.sites), udělá to někdo technický.', 'A finished app: add the websites to its teamwain.config.json (trust.sites), somebody technical does it.', 'Eine fertige App: Tragen Sie die Websites in ihre teamwain.config.json (trust.sites) ein, das macht jemand Technisches.'],
  claude: ['Claude v cloudu: správce Claudea ve firmě seznam vloží na claude.ai/admin-settings/cloud-environments do pole Allowed domains (Network access: Limited). „Allow package managers“ nechá zaškrtnuté.', 'Claude in the cloud: the owner of Claude in the company pastes the list at claude.ai/admin-settings/cloud-environments into Allowed domains (Network access: Limited), with "Allow package managers" left ticked.', 'Claude in der Cloud: Der Claude-Inhaber der Firma fügt die Liste unter claude.ai/admin-settings/cloud-environments in Allowed domains ein (Network access: Limited), „Allow package managers“ bleibt angehakt.'], copilot: ['Copilot: vlastník firmy na GitHubu tenhle seznam vloží v nastavení organizace do Copilot › Internet access › Custom allowlist. U něj platí každý web i se vším pod ním, proto je seznam bez hvězdiček.', 'Copilot: the owner of the company on GitHub pastes this one in the settings of the organization into Copilot › Internet access › Custom allowlist. There a website always includes everything under it, so the list has no asterisks.', 'Copilot: Der Inhaber der Firma auf GitHub fügt diese Liste in den Einstellungen der Organisation unter Copilot › Internet access › Custom allowlist ein. Dort gilt jede Website samt allem darunter, deshalb hat sie keine Sternchen.'], again: ['Tyhle služby změnu tady nevidí, po každé tam seznam vložte znovu.', 'These services do not see a change here, paste the list again after each one.', 'Diese Dienste sehen eine Änderung hier nicht, fügen Sie die Liste nach jeder neu ein.'],
});
/** Every checked website, the oldest first. */
export const allSites = async (db) => (await db.prepare('SELECT * FROM sites ORDER BY at, site').all()).results;

async function sitesPage(ctx) {
  const t = T(ctx.lang), list = await allSites(ctx.db), asked = siteOf(ctx.url.searchParams.get('sure')).site;
  const sure = asked && isOpen(asked) && !list.some((s) => s.site === asked) ? `<div class="wait"><div><strong>${esc(t('sure', { site: asked }))}</strong></div>${form('site-add', { site: asked, sure: 'yes' }, field(t('why'), 'why', { max: 120 }) + button(t('anyway')))}<div class="buttons"><a class="btn main" href="/sites">${esc(t('back'))}</a></div></div>` : '';
  const items = list.map((s) => row(s.site, `${isOpen(s.site) ? t('open') : isState(s.site) ? t('state') : ''}${t('by', { why: s.why ? `${s.why}. ` : '', who: s.actor === REMOVED_ADMIN ? TEXTS[ctx.lang][REMOVED_ADMIN] : s.actor, at: when(s.at, ctx.lang) })}`, act('site-remove', { site: s.site }, t('remove')), { state: isOpen(s.site) ? 'bad' : 'ok' }));
  return { title: t('title'), body: head(t('title'), t('note')) + sure + section(t('title'), items.length ? rows(items) : `<p>${esc(t('none'))}</p>`)
    + section(t('add'), form('site-add', {}, field(t('site'), 'site', { max: 300, required: true, hint: t('siteHint') }) + field(t('why'), 'why', { max: 120 }) + button(t('save'), { main: true })))
    + (list.length ? section(t('where'), `<p>${esc(t('newApp'))}</p><p>${esc(t('oldApp'))}</p><p>${esc(t('claude'))}</p><pre>${esc(list.map((s) => s.site).join('\n'))}</pre><p>${esc(t('copilot'))}</p><pre>${esc(forCopilot(list.map((s) => s.site)).join('\n'))}</pre><p>${esc(t('again'))}</p>`) : '') };
}
const history = (db, at, me, action, site) => db.prepare(`INSERT INTO history (at, actor, action, app) SELECT ?, ?, ?, ? WHERE ${ADMIN}`).bind(at, me, action, site, me);

export const sites = part({
  id: 'sites', nav: ['Weby', 'Websites', 'Websites'], pages: { '/sites': sitesPage },
  actions: {
    'site-add': { run: async ({ db, me, now, lang }, f) => {
      const t = T(lang), { site, why } = siteOf(f.get('site')), text = String(f.get('why') ?? '').replace(/\s+/g, ' ').trim().replace(/\.$/, '');
      if (why) return t(why); if (text.length > 120) return 'invalid';
      if (isOpen(site) && f.get('sure') !== 'yes') return { go: `/sites?sure=${encodeURIComponent(site)}` };
      if ((await db.prepare('SELECT COUNT(*) AS n FROM sites WHERE site <> ?').bind(site).first()).n >= SITES_MAX) return t('full', { n: SITES_MAX });
      const at = new Date(now).toISOString();
      await db.batch([db.prepare(`INSERT INTO sites (site, why, at, actor) SELECT ?, ?, ?, ? WHERE ${ADMIN} ON CONFLICT (site) DO UPDATE SET why = excluded.why, actor = excluded.actor, at = excluded.at`).bind(site, text, at, me, me), history(db, at, me, 'site-add', site)]);
      return { go: '/sites' };
    } },
    'site-remove': { run: async ({ db, me, now }, f) => {
      const site = String(f.get('site') ?? ''); if (!await db.prepare('SELECT 1 AS yes FROM sites WHERE site = ?').bind(site).first()) return 'invalid';
      await db.batch([history(db, new Date(now).toISOString(), me, 'site-remove', site), db.prepare(`DELETE FROM sites WHERE site = ? AND ${ADMIN}`).bind(site, me)]);
      return { go: '/sites' };
    } },
  },
});

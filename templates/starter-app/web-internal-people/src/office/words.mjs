// Texts of the office (T103a, #1203): one row = one sentence in all languages of the page, so none can be forgotten (a test counts them). `{name}` is filled in by the caller.
export const LANGS = Object.freeze(['cs', 'en', 'de']);

/** @param {Record<string, [string, string, string]>} table @returns {(lang: string) => (key: string, vars?: object) => string} */
export const words = (table) => (lang) => (key, vars = {}) => {
  const row = table[key];
  if (!row) throw new Error(`no text: ${key}`);
  return row[Math.max(0, LANGS.indexOf(lang))].replace(/\{(\w+)\}/g, (all, name) => (name in vars ? String(vars[name]) : all));
};

/** The right form for a number: Czech has three (1 appka, 2 appky, 5 appek), English and German two. `forms` = [one, few, many] or [one, many]. */
export const counted = (n, forms) => `${n} ${n === 1 ? forms[0] : forms.length === 3 && n >= 2 && n <= 4 ? forms[1] : forms.at(-1)}`;

export const OFFICE = {
  overview: ['Přehled', 'Overview', 'Übersicht'], people: ['Lidé', 'People', 'Personen'], settings: ['Nastavení', 'Settings', 'Einstellungen'],
  allRuns: ['Všechno běží', 'Everything runs', 'Alles läuft'], broken: ['Nefunguje: {names}', 'Not working: {names}', 'Funktioniert nicht: {names}'], unsure: ['Appky firmy', 'Apps of the company', 'Apps der Firma'],
  nothingWaits: ['Nic na vás nečeká.', 'Nothing waits for you.', 'Nichts wartet auf Sie.'], waits: ['Něco čeká na vás.', 'Something waits for you.', 'Etwas wartet auf Sie.'],
  apps: ['Appky', 'Apps', 'Apps'], noApps: ['Zatím tu není žádná appka. Přidáte ji na stránce Lidé.', 'There is no app yet. Add one on the page People.', 'Noch keine App. Fügen Sie eine auf der Seite Personen hinzu.'],
  runs: ['Běží', 'Runs', 'Läuft'], waiting: ['Čeká na spuštění', 'Waits to be started', 'Wartet auf den Start'], stopped: ['Zastavená', 'Stopped', 'Angehalten'], down: ['Nefunguje', 'Not working', 'Funktioniert nicht'], unknown: ['Zatím nevíme', 'Not known yet', 'Noch nicht bekannt'], notWatched: ['Nehlídá se', 'Not watched', 'Wird nicht überwacht'],
  critical: ['Kritická', 'Critical', 'Kritisch'], normal: ['Běžná', 'Normal', 'Normal'], tool: ['Pomůcka', 'Helper', 'Hilfsmittel'],
  level: ['Jak moc je důležitá?', 'How important is it?', 'Wie wichtig ist sie?'],
  'level-critical': ['Hlídáme ji ve dne v noci, každých 5 minut. O výpadku píšeme hned.', 'Watched day and night, every 5 minutes. We write about an outage at once.', 'Wird Tag und Nacht alle 5 Minuten überwacht. Bei einem Ausfall schreiben wir sofort.'],
  'level-normal': ['Hlídáme ji v pracovní době jednou za hodinu a po každé změně.', 'Watched once an hour in working hours and after every change.', 'Wird in der Arbeitszeit einmal pro Stunde und nach jeder Änderung überwacht.'],
  'level-tool': ['Zkontrolujeme ji jen po změně. O výpadku nepíšeme.', 'Checked only after a change. We do not write about an outage.', 'Wird nur nach einer Änderung geprüft. Bei einem Ausfall schreiben wir nicht.'],
  whoIn: ['Kdo smí dovnitř', 'Who may enter', 'Wer hinein darf'], nobody: ['Zatím nikdo', 'Nobody yet', 'Noch niemand'], change: ['Změnit', 'Change', 'Ändern'], save: ['Uložit', 'Save', 'Speichern'], open: ['Otevřít appku', 'Open the app', 'App öffnen'],
  stop: ['Zastavit', 'Stop', 'Anhalten'], start: ['Spustit', 'Start', 'Starten'], stopNote: ['Nikdo se do ní nedostane, data zůstanou. Spustíte ji jedním klepnutím.', 'Nobody gets in, the data stay. One tap starts it again.', 'Niemand kommt hinein, die Daten bleiben. Ein Tippen startet sie wieder.'],
  card: ['O appce', 'About the app', 'Über die App'], about: ['K čemu je (uvidí to kolegové)', 'What it is for (colleagues see it)', 'Wozu sie dient (Kollegen sehen das)'], url: ['Adresa appky', 'Address of the app', 'Adresse der App'], repo: ['Projekt na GitHubu', 'Project on GitHub', 'Projekt auf GitHub'],
  sensitive: ['Pracuje s citlivými údaji (mzdy, zdraví, hodnocení lidí)', 'Works with sensitive data (wages, health, reviews of people)', 'Arbeitet mit sensiblen Daten (Löhne, Gesundheit, Beurteilungen)'],
  reports: ['{who} hlásí: {text}', '{who} reports: {text}', '{who} meldet: {text}'], wishes: ['{who} si přeje: {text}', '{who} wishes: {text}', '{who} wünscht: {text}'],
  repair: ['Nechat opravit', 'Have it repaired', 'Reparieren lassen'], reply: ['Odpovědět', 'Reply', 'Antworten'], done: ['Vyřízeno', 'Done', 'Erledigt'], refuse: ['Teď ne', 'Not now', 'Jetzt nicht'], inWork: ['Opravuje se', 'Being repaired', 'Wird repariert'],
  repairHow: ['Předejte to AI, která appku staví. Text zkopírujte a vložte do jejího projektu.', 'Hand it to the AI that builds the app. Copy the text into its project.', 'Übergeben Sie es der KI, die die App baut. Kopieren Sie den Text in deren Projekt.'],
  news: ['Co se stalo', 'What happened', 'Was passiert ist'], seen: ['Přečteno', 'Read', 'Gelesen'], company: ['Název firmy', 'Name of the company', 'Name der Firma'],
  invalid: ['Tohle nejde uložit. Zkontrolujte, co jste vyplnili.', 'This cannot be saved. Check what you filled in.', 'Das kann nicht gespeichert werden. Prüfen Sie Ihre Eingaben.'], tooBig: ['Soubor je moc velký.', 'The file is too big.', 'Die Datei ist zu groß.'], failed: ['Tohle se nepovedlo. Nic se nezměnilo, zkuste to za chvíli znovu.', 'This did not work. Nothing changed, try again in a moment.', 'Das hat nicht geklappt. Nichts wurde geändert, versuchen Sie es gleich noch einmal.'],
  notReady: ['Databáze firmy potřebuje nejdřív úpravu. Postup je v README.', 'The database of the company needs an update first. The README says how.', 'Die Datenbank der Firma braucht zuerst eine Anpassung. Wie, steht im README.'],
};

export const DESK = {
  title: ['Vaše appky', 'Your apps', 'Ihre Apps'], none: ['Zatím tu nic nemáte. Napište správci, kterou appku potřebujete.', 'Nothing here yet. Tell the administrator which app you need.', 'Noch nichts hier. Schreiben Sie dem Administrator, welche App Sie brauchen.'],
  miss: ['Chybí mi appka', 'I miss an app', 'Mir fehlt eine App'], broken: ['Něco nefunguje', 'Something does not work', 'Etwas funktioniert nicht'], office: ['Správa', 'Administration', 'Verwaltung'],
  whatBroken: ['Co nefunguje?', 'What does not work?', 'Was funktioniert nicht?'], whatMiss: ['S čím by vám appka pomohla?', 'What would the app help you with?', 'Wobei würde Ihnen die App helfen?'], where: ['Ve které appce', 'In which app', 'In welcher App'], elsewhere: ['Jinde', 'Elsewhere', 'Woanders'],
  send: ['Odeslat', 'Send', 'Senden'], back: ['Zpět', 'Back', 'Zurück'], sent: ['Děkujeme, správce to má.', 'Thank you, the administrator has it.', 'Danke, der Administrator hat es.'], goes: ['Správci přijde váš text, vaše jméno, appka a čas.', 'The administrator gets your text, your name, the app and the time.', 'Der Administrator erhält Ihren Text, Ihren Namen, die App und die Zeit.'],
  others: ['Další appky ve firmě', 'More apps in the company', 'Weitere Apps der Firma'], othersNote: ['O přístup si můžete říct. Rozhodne ten, kdo za appku odpovídá, nebo správce.', 'You may ask to be let in. Whoever is responsible for the app or an administrator decides.', 'Sie können um Zugang bitten. Es entscheidet, wer für die App verantwortlich ist, oder ein Administrator.'], ask: ['Požádat o přístup', 'Ask to be let in', 'Um Zugang bitten'], unask: ['Vzít žádost zpět', 'Take the request back', 'Anfrage zurücknehmen'], asked: ['Čeká na rozhodnutí', 'Waits for a decision', 'Wartet auf eine Entscheidung'], refused: ['Teď vás dovnitř nepustili. Znovu požádat můžete za {n} dní od odpovědi.', 'You were not let in this time. You may ask again {n} days after the answer.', 'Diesmal wurden Sie nicht zugelassen. {n} Tage nach der Antwort können Sie erneut bitten.'],
  forYou: ['Čeká na vás', 'Waits for you', 'Wartet auf Sie'], wants: ['{who} chce do appky {name}', '{who} wants to enter {name}', '{who} möchte in die App {name}'], wantsNote: ['Rozhodujete, protože za ni odpovídáte.', 'You decide because you are responsible for it.', 'Sie entscheiden, weil Sie für sie verantwortlich sind.'], letIn: ['Pustit', 'Let in', 'Hineinlassen'], refuse: ['Nepustit', 'Refuse', 'Ablehnen'], wantsAdmin: ['Odpovědět teď může jen správce.', 'Only an administrator can answer now.', 'Antworten kann jetzt nur ein Administrator.'], notDone: ['Nepovedlo se to, nebo už to mezitím někdo změnil. Takhle to vypadá teď.', 'It did not work, or somebody changed it in the meantime. This is how it looks now.', 'Das hat nicht geklappt, oder jemand hat es inzwischen geändert. So sieht es jetzt aus.'],
  tooMany: ['O přístup můžete požádat nejvýš {n}krát za 24 hodin, znovu to půjde od {at}.', 'You may ask to be let in {n} times in 24 hours at most, and again from {at}.', 'Sie können höchstens {n}-mal in 24 Stunden um Zugang bitten, wieder ab {at}.'],
  notSent: ['Neodeslalo se to. Napište aspoň pár slov a zkuste to znovu.', 'It was not sent. Write at least a few words and try again.', 'Es wurde nicht gesendet. Schreiben Sie ein paar Wörter und versuchen Sie es noch einmal.'], yours: ['Co jste napsali', 'What you wrote', 'Was Sie geschrieben haben'],
  'state-new': ['Čeká na správce', 'Waits for the administrator', 'Wartet auf den Administrator'], 'state-work': ['Pracuje se na tom', 'Being worked on', 'Wird bearbeitet'], 'state-done': ['Hotovo', 'Done', 'Erledigt'], 'state-closed': ['Uzavřeno', 'Closed', 'Abgeschlossen'],
};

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
  card: ['O appce', 'About the app', 'Über die App'], about: ['K čemu je (uvidí to kolegové)', 'What it is for (colleagues see it)', 'Wozu sie dient (Kollegen sehen das)'], url: ['Adresa appky', 'Address of the app', 'Adresse der App'], owner: ['Kdo za ni odpovídá (e-mail)', 'Who is responsible (e-mail)', 'Wer verantwortlich ist (E-Mail)'], repo: ['Projekt na GitHubu', 'Project on GitHub', 'Projekt auf GitHub'],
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
  notSent: ['Neodeslalo se to. Napište aspoň pár slov a zkuste to znovu.', 'It was not sent. Write at least a few words and try again.', 'Es wurde nicht gesendet. Schreiben Sie ein paar Wörter und versuchen Sie es noch einmal.'], yours: ['Co jste napsali', 'What you wrote', 'Was Sie geschrieben haben'],
  'state-new': ['Čeká na správce', 'Waits for the administrator', 'Wartet auf den Administrator'], 'state-work': ['Pracuje se na tom', 'Being worked on', 'Wird bearbeitet'], 'state-done': ['Hotovo', 'Done', 'Erledigt'], 'state-closed': ['Uzavřeno', 'Closed', 'Abgeschlossen'],
};

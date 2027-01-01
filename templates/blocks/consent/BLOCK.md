---
id: consent
version: 2
profiles: web-pwa, web-auth, expo, flutter, android-kotlin, ios-swift, python-data
when: The app will hold real data about pay, health, attendance, evaluation of people or job applicants.
asks.cs: Bez otázky, jen to člověku oznam. Před vložením skutečných dat appka ukáže upozornění a požádá o potvrzení, se smyšlenými daty jde pracovat hned.
asks.en: No question, just tell the person. Before real data goes in, the app shows a warning and asks for a confirmation; made-up data works right away.
asks.de: Keine Frage, nur mitteilen. Vor den ersten echten Daten zeigt die App einen Hinweis und bittet um eine Bestätigung; mit erfundenen Daten geht es sofort los.
---
# Informed consent before the first real data

The person who runs the app learns what it can do harm with and confirms it knowingly. It is a warning, not a lock: nobody else has to agree.

**Who confirms: the operator**, the one who runs the app or works with data about others in it. With sign-in that is a role or a setting the server
knows, not a choice on the screen: the first operator is the owner of the app, named in the settings of the server before anybody signs in, never
the first one who signs in. Without sign-in it is the person at the app. One consent of the operator is enough for the whole app. Whoever
enters only their own data (an employee their hours, an applicant their form) confirms nothing; at most they see a short note about what is stored.

**A web app that keeps data in the browser: look at the address first.** At `<owner>.github.io` all apps of the same owner and every preview of a change (`/preview/pr-7/`, code nobody has
checked yet) share one storage: they can read the data, change them and send them away. Tell the person before you build it: real sensitive data belong only into an app on its own domain
(`docs/domena.md` of Teamwain) with previews switched off (`"app": { "previews": false }` in `teamwain.config.json`). A sign-in kept in the browser is shared the same way.

## Steps
1. **Texts:** the task holds for each topic its name, `version`, warning and consent sentence. Copy them **word for word** into one file of the app
   (`{ topic, version, warning, consent }`), do not write them again elsewhere. If the task has none, write for each topic one warning about the
   concrete harm and one sentence in the first person that names the data and what the person will do about it, with version 0.
2. **Made-up data first:** the app starts with example data and everything works with it, without any consent. A visible line says
   "Example data, do not enter real data here" and next to it is the button "Start with real data". With sign-in only the operator has the button;
   until the consent the others read "This app is not ready for real data yet". **An app that already holds real data** keeps them where they are,
   gets no example data among them and asks the operator for the consent before the next write.
3. **The screen:** the button opens it before the first real data. It shows the warning of every topic of the app and under each its consent sentence
   as the label of its own checkbox. When `location.hostname` ends with `.github.io`, the first line of the screen says: "This address is shared: your other apps and
   previews of changes can read what you enter here. Move the app to its own domain before you enter real data." A preview never offers "Start with real data". The checkboxes are **empty**; "Continue" works only when all are ticked. "Back to example data" is always there (in an
   app that already holds real data "Not now", which leaves it for reading). An app without a screen (a script) that a person
   starts prints the warning and the sentence at the first run with real data and asks for each topic, with no default answer "yes": an empty answer means no.
   A script that runs by itself on a schedule asks nobody, see below.
4. **Store the consent** when the operator continues: who (the signed-in operator; without sign-in leave it out, do not ask for a name), when (a moment
   in UTC), `topic`, `version` and the sentence as it was shown. One record per topic, next to the data of the app. Older records stay.
   If it cannot be stored, say so and stay on the screen.
5. **One function** decides whether real data may be written: every topic of the app has a record with the same `topic` **and** `version`,
   with sign-in given by the operator. The record then holds for the writes of every user.
   Every way in calls it: a form, an import (before the file is read), a restored backup, a sync. With a server the server checks it too, and takes a consent only from the operator.
6. After the consent a new app starts with empty real data; in an app that already held real data they all stay as they were.
   Example data stays apart and never gets into real lists, totals or export.
   Restoring a backup never deletes or overwrites the stored consents, even when it replaces all other data (block `import-data`, step 10).
7. **Ask the operator again** when a topic is added or the `version` of a text changes: only for what is missing, before the next write. Whoever changes what data
   the app holds adds the topic, whoever changes a text raises its `version`. Data already in the app stays readable and can be exported and deleted.
8. In the settings show what was confirmed, when and by whom, with the full sentence.

## A script that runs by itself on a schedule
Nobody is there to answer, and every run may start on a new machine. So the operator confirms **once, ahead**, and the record lives in the project.
Here the operator is a person from `trust.actors` in `teamwain.config.json` (never the account of an organization or a bot). Nobody waits for them:
the script is built and runs with made-up data in the meantime.
1. **The person confirms with a new idea** (the form for ideas, label `teamwain:idea`), no terminal is needed. Its text is ready to copy: it names the
   script and for every topic holds the key, the `version` and the consent sentence word for word, and asks to store the consent. They find it, with the
   warnings, in the comment under the idea the script came from and in `out/report.md`. A comment in an issue is not enough: nobody picks it up.
2. **From that idea comes a task** with `consent.json` in `touches`: topic, version, the sentence, when and who (the author of the idea) and a link to it.
   The AI adds the record as a pull request the person can read. Without such an idea the AI never writes the record, not even as a draft:
   silence, a label, an idea of somebody else or one without the sentence is no consent.
3. **Every run** reads `consent.json` from the project and uses the function of step 5. It never asks, never waits for the keyboard and never writes the record itself.
4. **No valid record:** the run writes no real data. It says so in plain words in its log and at the start of `out/report.md`: which topic waits, its
   warning, and the exact text of the new idea that confirms it. With made-up data it runs as usual.
5. **A script that already works with real data:** add the check only together with the record, in the task made from the confirming idea, so no run in between stops.
   The same for a new topic or a new `version`: until the record is there, the script goes on as before and only the new part runs with made-up data.

## Common mistakes
- A checkbox ticked in advance, or "Continue" that counts as consent by itself.
- The consent asked from every user: an employee would promise something only the operator can keep.
- A general "I agree with the terms": the person does not learn what can go wrong.
- The check only in the form: an import or a restored backup gets around it.
- Only `consent: true` stored: after a change of the text nobody knows what the person confirmed.
- A restored backup that brings the consent of somebody else: check before the restore, and consent from the backup does not count.

## Test
- A fresh app: the example data can be edited, and a write of real data without consent is refused in the form, the import and the restore.
- The checkboxes are empty when the screen opens, also the second time; with one of two ticked "Continue" does nothing.
- After the consent the record has the time, the topic, the version and the sentence, with sign-in also the user; after a reload the app does not ask again.
- A raised `version` asks again, only for that topic. An added topic asks again. The old records are still there.
- With sign-in: a user who is not the operator never sees the checkboxes, and the server refuses a consent sent by them. Before the consent of the
  operator their write of real data is refused with the note; after it they write without confirming anything.
- An app with real data from before: after the update all of it is there, and only the next write waits for the consent.
- An app without a screen: an empty answer stores no consent and writes no real data.
- A scheduled run with no keyboard and a fresh copy of the project: with the record in `consent.json` it writes real data and asks nothing; without it,
  or with an older `version`, it ends by itself, writes no real data and `out/report.md` holds the warning and the text of the new idea to copy.
- A backup without consents, or with those of somebody else, is restored: the stored consents are the same as before.
- With sign-in: somebody else signs in before the owner and is no operator.
- By hand: the screen on a phone and by keyboard; the label of the checkbox ticks it.

## Never
- Require a confirmation or an approval from anybody else than the operator (the IT department, a manager, the users).
- Make the first one who signs in the operator.
- Write a consent into the project without a new idea of a person from `trust.actors` that holds the sentence.
- Promise that a comment in an issue is enough to confirm.
- Refuse, weaken or leave out a function of the app because its topic is sensitive.
- Block work with made-up data or hide data that is already in the app.
- Claim that the consent makes the app lawful: it does not free anyone from their duties.

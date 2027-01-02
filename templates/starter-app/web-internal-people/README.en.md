# The office of the company

The list of people and apps, the desk, watching, the library of the company and copies of data. All of it runs in the company's Cloudflare, nobody else sees it. Four parts over one database:

| Part | Who may open it | What it does |
|---|---|---|
| `people-gate` (`wrangler.gate.toml`) | public | only tells the Cloudflare gate whether to let a person in. It refuses a question that Cloudflare did not sign. |
| `people-admin` (`wrangler.admin.toml`) | administrators only | people and access, overview of the apps, library, connections, AI, taking data back, history of changes |
| `company-desk` (`wrangler.desk.toml`) | everybody on the list | the desk: the apps a person may enter, "something does not work" and asking to be let in. Whoever is responsible for an app answers colleagues here |
| `company-core` (`wrangler.core.toml`) | nobody, it has no address | watches the apps, makes copies of data, puts a failed version back, hands apps the data an administrator allowed |

## Setup (once)

You need the Cloudflare account of the company and Node.js 22 (or a GitHub Codespace, it is there already). First switch on the sign-in in Cloudflare: https://one.dash.cloudflare.com, choose a name for the company and the plan Free. Then run (you may put a newer version in place of the one in the command):

```sh
npx --yes github:teamwain/teamwain#v0.15.0 office setup --lang en --admin your@email.com
```

1. The command shows a link where a one-time key with everything needed is made. Paste the key into the window; it is not shown and not stored anywhere.
2. First it prints a plan. The same command with `--yes` does it: the database in the EU, the four parts, the locks, the watcher and the keys, each for one thing only. At the end it tries from outside that the locks are closed.
3. Open the administration and add a second administrator right away. They must be a member of the Cloudflare account too. Remove yourself only after they have signed in.
4. Delete the key from the first step, the command prints the link.
5. Invite people only after you let them into at least one app. Who is only in People gets no code by e-mail.

**How people sign in:** today with a code that comes by e-mail. **Coming soon:** the company account of Google or Microsoft as the first choice, the code stays as a backup. Who may go where is still decided only by the list of people.

Administrators sign in to the administration with their Cloudflare account, do not make an OAuth application of your own on GitHub. **Do you want a second step from them too (such as a phone)?** In Zero Trust give the App Launcher the same rule the administration has, `Teamwain: administrators` (Access controls → Access settings). A phone is added there, and without a rule nobody gets in.

You may run the command again at any time, what is there stays. More can come later: `--mail-from notices@company.com` (messages to administrators by e-mail, the domain must be switched on in Cloudflare Email), `--server` (copies of data on the server of the company), `--renew` (new keys, for example after an administrator leaves), `--github company` (the reminder when a creator is removed then leads straight to the members of your organization, `GITHUB_MEMBERS_URL`). The invitation holds the address of the desk (`APPS_URL`).

**A new app:** `office app --name stock --title "Stock" --project company/stock --data --admin your@email.com --yes`. It makes the lock, the database and the line in the list, and connects the project, so an approved change puts itself out. Until you let somebody in, nobody gets there. For the first app the command also wants a second key, the one by which Cloudflare puts out the apps (it shows the link). **Do not delete that one.** It may change the programs of the company, so give it to nobody. At the end the command waits to see how the first deploy went.

**A trial** is a second app beside the live one, where you click through a change before you approve it. It has its own address (`stock-zkouska`), its own lock and an empty database. **It holds no data of the company** and cannot reach them, enter only made-up data. Administrators, the owner of the app and the deputy may enter. It is put out from the branch `teamwain/zkouska`.

- **Without commands** (a private project with `office.actions: true` in its settings): in the project of the app on GitHub, Actions → Company desk → Run workflow. Choose `trial of an app` and write the name of the app into `name` (`stock`), or `remove a trial` and the whole name of the trial (`stock-zkouska`). Read the plan and answer "yes".
- **By a command:** `office trial --app stock --yes`, to remove it `office trial --remove stock-zkouska --yes`.
- The removal deletes only what the trial itself made, with its data. It cannot delete the live app or its database.
- Making trials may still be switched off in your version. The task and the command then say so and make nothing.

**May the AI of employees ask an app?** You switch it on and off in the same place on GitHub: choose `the AI may ask an app`, write the name of the app into `name`, set `switch` to `on` or `off`, read the plan and answer "yes".

**Did the person who made the second key leave?** The apps keep running, only changes stop being put out. Run `office refresh --new-key --yes`: you make a new key and all the apps get it.

The command never takes a program or a database it did not make itself. A rule somebody removed from a lock is not put back, it only says so.

**A new version of Teamwain:** `office setup` and then `office refresh`, both with `--yes`. The second one puts all connected apps out again, the old and the new gate do not understand each other.

**An older app and the new version:** when `ask.mjs` is missing in its `src/`, or its lock is older, the check before the deploy refuses it. Put it right in the project of the app:

1. Run `office files`. It names the files of the lock that differ and writes nothing over.
2. Delete the files it named (leave `src/app.mjs`) and run the command again. It writes the new ones, `ask.mjs` too.
3. Approve the change and then run `office refresh --yes`, which puts the app out with the new check.

## What an administrator finds on the overview

- **All apps in one table:** what waits for you at the top, below it who is responsible for each app, what data it has, when it was last used, which version runs and who builds it. You can search, filter and download it. What we do not know says "not known". We do not count how many different people opened an app, you only see how many may enter.
- **Apps:** how important each one is. A critical one is watched all the time, a normal one in working hours, a helper only after a change. A plain program watches, no AI, so it costs no tokens.
- **A failed change** goes back to the previous version by itself within minutes. The administrators get a message about that and about every repair of a published app. Data are not taken back by it.
- **Library:** colours, logo and font of the company, templates (Word, PowerPoint, Excel, a DXF drawing) and knowledge. The apps take them from here, a new version is used everywhere at once and the previous one can be put back. Files with macros are refused. Before you build the next app, download "For building the next app" there and add the file to the idea in the setup wizard, so the AI knows the rules written as text or in Word from the start. What does not fit is listed at the end of the file, add it on its own. **Checked websites:** the page "Websites" keeps the list of websites the AI reads without asking while it builds. For one where anybody may write it asks a second time. The list is in the file "For building the next app"; for Claude in the cloud and for Copilot you have to paste it into their settings, and again after every change, the page says where.
- **Connections:** what the apps may share. Nothing flows by itself, you allow single columns, only for reading, and stop it at any time. An app that may read sensitive data is marked as sensitive and stays so after the connection is stopped, because it keeps its copy. Only you take the mark off, on its page.
- **Microsoft 365:** connects one chosen file (Word, Excel, PowerPoint, PDF…), a whole folder with the folders in it, or a list of SharePoint, only for reading and without a stored password. **Mind the rights:** by connecting it the file, folder or list gets rights of its own at Microsoft and stops taking them from the site; whoever you let into the whole site later has to get access to this one separately. Files of Teams belong here too. You see the beginning and confirm what the apps may be offered; until then nothing of it goes anywhere. What is in the files is the column `Content`: without it an app sees only their names, and you have to tick it yourself. A file is given out only when it stands in the connected folder right now. A notebook, a shortcut and a folder closed to us are only named; a file with rights of its own may not show at all. A text over 2,000 characters in one cell ends with `[…]`. We read 2,000 files or about 30 folders at most, and of a list 12 columns with people or from another list; more is not connected and you are told. When our access ends, the apps stop getting the data. The page prints a short script for the Microsoft administrator to run in https://shell.azure.com, and a second one only for companies that want lists too. It does not read mail or chats of Teams yet. **Google** has the same rules: Sheets, Docs, Slides, other files, whole folders and shared drives. The administrator of Google runs a short script once in https://shell.cloud.google.com and the company gets an address; an app sees only what somebody shares with this address as a viewer. A company that forbids sharing outside has to allow it for this address. What is shared may be connected by every administrator of the desk, even one who cannot see it in Google. We know a change by the time of the last edit, so a table with `IMPORTRANGE` or `NOW` may be older than it looks. Documents of Google are read as Word, Excel and PowerPoint, 10 MB each at most.
- **Notion, Slack and Dropbox:** the same page and the same rules (only reading, nothing before you confirm it). **Notion** and **Slack** with a key the company makes and we store sealed; the page says where and with which rights. From Notion we read a page as text, or a database as a table (about 2,900 rows, columns known by their number, not by the name; relations and buttons are left out), only what somebody shares with the connection. From Slack the messages of one channel somebody invited the robot to, the last 90 days; answers in threads only as a number, private messages never, names of colleagues only in the column `Who`, which is never ticked by itself. **Dropbox** with a sign-in: one folder just for the desk, we do not see the rest. "Disconnect" deletes the key and the data that were read; at Dropbox it ends the access there too, the keys of Notion and Slack you cancel there. A `rollup` over more than 25 records may be inexact in what Notion answers here; a cell with 25 people or more ends with the mark `[…]`. Tried only on made-up services.
- **Calendars of Google and Microsoft 365:** when, what, where and the status, 30 days back and 180 ahead. With Google the calendar is shared with the address of the company, with Microsoft the administrator adds the mailbox to the group "Company desk calendars" (the text for them is on the page); we see no other mailbox. We do not read the description, who is invited or the link into a meeting, and a private event is only a time. Not yet tried with a real account.
- **AI:** a key of Claude, ChatGPT or Gemini, or the address of your own model. It is off until you switch it on, for each app separately and with a monthly limit of questions and tokens (limit the money at the provider). What an app sends goes out as it is, so an app with sensitive data needs one more permission from you. It can also read the descriptions of the apps and suggest connections; it does not see the data of the apps and you decide.
- **Data back in time:** you take the database of an app back by an hour, to this morning or to a chosen time (30 days back, 7 on the free plan). It can be undone.
- **Use:** which apps people really open and which nobody has opened for 30 days. It is off, you switch it on at the page "Use"; tell the people first. We store how many times an app was opened on which day; where fewer than 5 people may enter, only the month of the last opening. We do not store who it was, but where only one person may enter it is clear anyway. Nothing stops by itself. The summary "after 30 days" can be downloaded.
- **Who is responsible for an app:** on the page of the app you choose an owner and a deputy from the list of people. They let in colleagues who ask on the desk; they change nothing else and get no access by it themselves. About an app with sensitive data an administrator always decides, and nobody decides about their own request. Colleagues see the app only when you tick it there, as a name and a sentence what it is for. When the owner leaves, the deputy decides, otherwise an administrator, and the app says "Needs an owner".
- **Record:** who, when, what and at which app, for 12 months. It can be downloaded as a table.
- **Papers for IT and a lawyer:** one file made from what is really set up. It is a self-assessment, not a certificate.

## Copies of data

Every night a copy of every database is made and stored in R2 in the account of the company in the EU, for 90 days, then Cloudflare deletes it. The copies have no lock against deletion: whoever manages the Cloudflare account can delete them earlier, for example when somebody asks to be erased. `office setup` sets the rule only in a storage it made itself or in an empty one without a deletion rule; with any other it says so and you set the period. R2 has to be switched on once in Cloudflare (it wants a payment card, the first 10 GB are free). **On the server of the company:** run `office setup --server --yes`, copy `server/pull-backups.mjs` and the file `company-server.env` to the server and run `node --env-file=company-server.env pull-backups.mjs /copies` every hour. The server asks by itself, nothing is opened into the company. After 90 days the script deletes the files it made, but it always keeps the last copy of each app; copy it to the server again after a new version of Teamwain. The copy of the list of people stays in the cloud, the signing key is in it. Try a recovery into a trial database once a quarter.

## Roles

| Role | In the apps | In managing people |
|---|---|---|
| user | only the apps you let them into | no access |
| creator | the same as a user | no access; must be in the GitHub of the company too, add them there separately |
| administrator | the same as a user | changes the list of people |

## Every day

- **Add:** e-mail → "Add" → "Let into" the app. If the e-mail has another domain than the administrators, the page asks before it saves. The code by e-mail comes to a person only when they may open at least one app.
- **Invite:** open "Invitation" next to the person → "Copy" or "Open in my e-mail". You send it from your own e-mail, managing people sends nothing. It holds the exact e-mail and the sentence "No code arrived? Ask the administrator to add you." Who is not on the list gets no code, although the page says it was sent.
- **Remove:** "Remove". The apps keep the person out on the next load, even while still signed in. For a creator or an administrator the page reminds you where else to remove them: from the GitHub of the company, from Cloudflare (members of the account) and from the AI account of the company. It does not do it itself. Do the same for somebody who was a creator or an administrator earlier.
- **Bring back somebody removed by mistake:** "Recently removed" → "Bring back", within 30 days. The access to the apps comes back too. An administrator comes back as a user; you have to make them an administrator again.
- The last administrator cannot be removed.

## How long things are kept

The cleaning runs by itself once a day in `people-admin`, so once the period is over, the data is deleted the following day at the latest. It writes "old records deleted" into the history, without names and e-mails.

| What | How long | Then |
|---|---|---|
| a removed person: e-mail, role, apps and the time of the removal | 30 days | deleted, the person cannot be brought back |
| the history of changes, with the e-mails of removed people too | 12 months | deleted |
| the e-mail of an administrator next to what they set up (files, connections, websites, settings), once they are no longer in the list of people | 12 months | replaced by "removed administrator" |
| copies of data in the cloud | 90 days | deleted, as a rule within a day |
| messages of colleagues to the administrator | 12 months; of a removed person 30 days | deleted |
| a request to be let into an app | until it is answered, 12 months at most; a refused one 30 days | deleted, then the person may ask again |
| how many times which app was opened on which day, below 5 allowed people only the month (only when you switch counting on) | 400 days | deleted |

- The periods are in one place, `src/retention.mjs`. **Have the lawyer of the company confirm them before you start.**
- Deleted data stay in the history of the database that Cloudflare keeps: 30 days, 7 days on the free plan.
- Cloudflare keeps its own record of changes in the account of the company for 18 months. The cleaning does not touch it.
- **A company that has the list already:** run the three commands of the part "Close all apps" in the given order. Without the change of the database removing works, but nobody can be brought back, the cleaning does not run and no creator can be added. The people, their access and the history go through the change as they are.

## Close all apps

A stolen notebook or a suspicion: in `people-admin` press "Close all apps for people" and confirm. From the next request nobody gets into any app, not even an administrator. Then try to open any app and reload the page in a minute: it should show "The gate confirmed it". The confirmation holds for 10 minutes. The data stay, managing people keeps working and the history shows who closed them and when. Remove the people you do not trust and press "Open the apps".

- **What it does not do:** it does not stop automatic jobs inside the apps, signs nobody out of Cloudflare, and a connection that is already open may last a little longer.
- **A company that has the list already:** in this order `npx wrangler d1 migrations apply people --remote -c wrangler.gate.toml`, `npx wrangler deploy -c wrangler.gate.toml`, `npx wrangler deploy -c wrangler.admin.toml`. Until the first step is done the apps work as before and the button is missing. With the old gate the button would close nothing. **Do not deploy the gate gradually by percentage:** with two versions at once the older one lets people in while the page says closed. Then deploy all apps again, so that they tell people "The apps of the company are closed now". Who is only signing in sees just the refusal of Cloudflare.
- **"The closing cannot be confirmed, the apps may be open":** the gate has not reported since the closing or in the last 10 minutes, or an older version runs that does not know the button. Try to open any app and reload the page in a minute. The message stays? 1. In Zero Trust → **Access controls → Applications** remove the rule "People" from every app and press **Revoke existing tokens**; leave `people-admin` as it is. 2. Run the three commands of the previous point. 3. Give the rule "People" back to one app and try to open it. Once the page confirms the closing, give it back to the others. After a return to an older gate the page may show the old confirmation for 10 more minutes.
- **"It cannot be found out whether the apps are closed":** the table `stop` is missing in the database or has another shape. If it has another shape, delete it first: `npx wrangler d1 execute people --remote -c wrangler.gate.toml --command "DROP TABLE stop"`. `npx wrangler d1 execute people --remote -c wrangler.gate.toml --file migrations/0002_stop.sql` makes a new one; the apps are open then. **If the suspicion lasts, close them again at once.**
- **After the database went back in time (Time Travel):** the old state of the apps and the old list of people came back too. Check at once what the page shows, close the apps again and remove again whoever you had removed in the meantime. Deleted data came back too, the next cleaning deletes them.
- **A stolen notebook of an administrator:** the thief would open the apps again. So **another administrator** first presses "Make user" or "Remove" for the stolen account in `people-admin`, then signs it out of Cloudflare (Zero Trust → **Team & Resources → Users** → the person → **Action → Revoke**) and removes it from the members of the Cloudflare account. Only then do they close the apps.

## When something does not work

- **After an update of the gate** deploy all apps again at once, and the other way round. Until then they show "Locked" (`not-on-the-list` in the log).
- **The list does not answer:** the apps stay locked. An administrator gets into `people-admin` as a member of the Cloudflare account, the gate is not needed for that.
- **What the lock cannot guarantee:** an administrator of the Cloudflare account can switch the locks off or change the database directly. Keep them few, with two-step verification.
- The signing key is in the database too. Do not send its backup to anybody and do not put it into the repository.
- The company should be on the **paid Workers plan**. The gate is public: on the free plan a stranger can flood it, use up the daily limit and leave the apps locked.

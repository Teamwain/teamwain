# Design: what to give the factory, and what it does with it / Design: co dodat a co s tím Teamwain udělá / Design: was du liefern musst

T19b (#398), T19c1 (#412), umbrella #390. English · [Česky](#česky) · [Deutsch](#deutsch)

## English

**The rule:** the factory does not invent a look. Screens are built against the design input of the project (`design/`). Without it AI picks colours, fonts and layouts on its own and the result is generic.

### What to give (the form of the installation: "Do you have a design?")

| Choice | You give | What the factory writes |
|---|---|---|
| `link` | a link (Figma or a web page), one line | the link in `design/brief.md` as data; default tokens |
| `screenshots` | optionally a note; you attach the screenshots to an issue | the note in `design/brief.md`; default tokens |
| `brand` | `primary=#6b9080; accent=#f6f4e8; font=Inter; radius=12; logo=https://...` (any of them, separated by `;`) | colours, font and radius in `design/tokens.json`; the line in the brief |
| `reference` | an app you like and why | the text in `design/brief.md`; default tokens |
| `none` (default) | nothing | a brief that says Teamwain supplied the base look; default tokens |

One line, at most 300 characters. Nothing is guessed: a colour without a key (`primary=`, `accent=`, `surface=`, `text=`) is not used, and the factory says so.

### What the factory does with it

1. `design/brief.md` (who it is for, tone, references, what you do not want; the items you did not give are marked "not given yet") and `design/tokens.json` (colours, font, radius, spacing) are written into the new repository. A file that is already there is never overwritten.
2. Your text is **data**: it is shortened, cleaned, escaped and shown in a code span. Nobody who reads the brief takes it as an instruction.
3. Colours are checked: text on the background and the label on the main colour need a contrast of at least 4.5:1 (WCAG AA). If they do not reach it, the installation comment and the brief say so in a plain sentence. The colours are **not** changed behind your back.
4. The role "Zadavatel" reads the brief (`<!-- teamwain-design v<version> choice=... -->` on the first line). With `none` in a new project (`v2`) there is **no separate design task and nothing to approve beforehand**: the app starts with the base look (white background, `#F6F7F8` panels, `#12151B` text, main colour `#1F4FD8`, Inter where the device has it, radius 12). Before the plan the AI looks at good apps of the same trade on the web (inspiration only, nothing is copied) and the plan shows its proposal **as a picture of the main screen** (colours, font style, layout); your one yes approves both, and the first screen is built that way (`design/tokens.json`, `primaryReason`). A project with a `v1` brief behaves as before: its first task is a design-system proposal with risk B that you approve. Without a brief (an older project) it asks.
5. The web starter (`web-pwa`, `unsure`) takes colours, font, radius and spacing from `design/tokens.json` (CSS variables made at start by `src/ui/tokens.ts`). A colour written into `src/ui` is a finding; a test checks it.
6. The other starters read the same file (T19c1): the sign-in overlay (`web-auth`, its `demo.css`) uses the CSS variables of the web starter; Expo reads `design/tokens.json` in `src/ui/theme.ts` (checked in `src/core/theme.ts`) and takes the colours of `app.json` (splash, colour of the app) from it at the installation; Flutter has the file as an asset and builds its `ThemeData` in `lib/ui/theme.dart`. A value that is not valid is not used (the starter value is) and is named in the log. A test checks every starter: no colour in `src/ui` / `lib/ui` outside `theme.ts`, `tokens.ts`, `theme.dart`.

### What it does not do yet

- The Android (Kotlin) and iOS (Swift) starters use the system theme of the platform and do not read the tokens yet. T19c (gate against hard-coded fonts and placeholder texts, doctor + gate) is still to come. The files `design/*` are written for every new project anyway. When the main colour changes in `design/tokens.json`, the task that changes it also writes it into the places that do not read the tokens: web: the colour constant in `scripts/make-icons.mjs` (then run the script, it rewrites `public/icons/*.png`), `public/manifest.webmanifest` (`theme_color`), `index.html` (`theme-color`); Expo: `app.json` (`primaryColor`); Python: `.streamlit/config.toml` (`primaryColor`); Android: `app/src/main/res/values/ic_launcher_background.xml`, `themes.xml` and the Compose theme in `ui/`; iOS: the accent colour (`.tint`) in `App/`.
- `public/manifest.webmanifest` (the splash screen of the installed app) keeps the colours of the starter; the browser bar colour follows `primary`.
- The font is a name only (`font=Inter`); loading a web font file is a separate task.
- The advisor result block (`teamwain-profile/1`) has no design field; the advisor's comment on the issue reminds you of the file and the form field.
- An existing project of your own is adopted as it is: no `design/` files are written into it.

### Why

An AI that is not told how it should look picks the average of everything it has seen. A brief and tokens are cheap to give and make every later screen answer to one source.

## Česky

**Pravidlo:** Teamwain si vzhled nevymýšlí. Obrazovky se staví proti designovým podkladům projektu (`design/`). Bez nich si AI vybere barvy, písma i rozložení sama a výsledek je obecný.

### Co dodat (formulář instalace: „Máš design?“)

| Volba | Co zadáš | Co Teamwain zapíše |
|---|---|---|
| `link` | odkaz (Figma nebo web), jeden řádek | odkaz v `design/brief.md` jako data; výchozí tokeny |
| `screenshots` | volitelně poznámku; screenshoty přiložíš do issue | poznámku v `design/brief.md`; výchozí tokeny |
| `brand` | `primary=#6b9080; accent=#f6f4e8; font=Inter; radius=12; logo=https://...` (cokoli z toho, odděleno `;`) | barvy, písmo a zaoblení v `design/tokens.json`; řádek v briefu |
| `reference` | appka, která se ti líbí, a proč | text v `design/brief.md`; výchozí tokeny |
| `none` (výchozí) | nic | brief s tím, že základní vzhled dodal Teamwain; výchozí tokeny |

Jeden řádek, nejvýš 300 znaků. Nic se nehádá: barva bez klíče (`primary=`, `accent=`, `surface=`, `text=`) se nepoužije a Teamwain to řekne.

### Co s tím Teamwain udělá

1. Do nového repozitáře zapíše `design/brief.md` (pro koho, tón, reference, co nechceš; co jsi nezadal(a), je označeno „zatím nezadáno“) a `design/tokens.json` (barvy, písmo, zaoblení, rozestupy). Už existující soubor nikdy nepřepíše.
2. Tvůj text jsou **data**: zkrátí se, vyčistí, escapuje a zobrazí v kódovém úseku. Nikdo, kdo brief čte, ho nebere jako pokyn.
3. Barvy se kontrolují: text na pozadí a popisek na hlavní barvě potřebují kontrast aspoň 4,5:1 (WCAG AA). Nedosáhnou-li ho, komentář k instalaci i brief to řeknou obyčejnou větou. Barvy se ti **nepřepíšou** pod rukama.
4. Role „Zadavatel“ brief čte (`<!-- teamwain-design v<verze> choice=... -->` na prvním řádku). Při `none` se v novém projektu (`v2`) **nezakládá samostatný návrh vzhledu a nic se předem neschvaluje**: appka začíná se základním vzhledem (bílé pozadí, plochy `#F6F7F8`, text `#12151B`, hlavní barva `#1F4FD8`, Inter tam, kde ho zařízení má, zaoblení 12). Před plánem se AI podívá na webu na dobré appky stejného oboru (jen inspirace, nic se nekopíruje) a plán ukáže její návrh **jako obrázek hlavní obrazovky** (barvy, styl písma, rozložení); jedním ano schválíš obojí a první obrazovka se tak postaví (`design/tokens.json`, `primaryReason`). Projekt s briefem `v1` se chová jako dřív: jeho první zadání je návrh design systému s rizikem B, který schválíš. Bez briefu (starší projekt) se zeptá.
5. Webový starter (`web-pwa`, `unsure`) bere barvy, písmo, zaoblení a rozestupy z `design/tokens.json` (CSS proměnné, které při startu vyrobí `src/ui/tokens.ts`). Barva napsaná natvrdo v `src/ui` je nález; hlídá to test.
6. Ostatní startery čtou stejný soubor (T19c1): přihlašovací overlay (`web-auth`, jeho `demo.css`) používá CSS proměnné webového starteru; Expo čte `design/tokens.json` v `src/ui/theme.ts` (kontroly jsou v `src/core/theme.ts`) a barvy v `app.json` (úvodní obrazovka, barva appky) z něj bere při instalaci; Flutter má soubor jako asset a `ThemeData` staví v `lib/ui/theme.dart`. Neplatná hodnota se nepoužije (použije se hodnota starteru) a je pojmenovaná v logu. Test hlídá každý starter: žádná barva v `src/ui` / `lib/ui` mimo `theme.ts`, `tokens.ts`, `theme.dart`.

### Co zatím neumí

- Starter Android (Kotlin) a iOS (Swift) používají systémový vzhled platformy a tokeny zatím nečtou. Zbývá T19c (brána proti natvrdo zapsaným písmům a zástupným textům, doctor + gate). Soubory `design/*` se zapíšou každému novému projektu i tak. Změní-li se hlavní barva v `design/tokens.json`, úkol, který ji mění, ji zapíše i do míst, která tokeny nečtou: web: konstanta barvy v `scripts/make-icons.mjs` (pak skript spustit, přepíše `public/icons/*.png`), `public/manifest.webmanifest` (`theme_color`), `index.html` (`theme-color`); Expo: `app.json` (`primaryColor`); Python: `.streamlit/config.toml` (`primaryColor`); Android: `app/src/main/res/values/ic_launcher_background.xml`, `themes.xml` a Compose vzhled v `ui/`; iOS: barva zvýraznění (`.tint`) v `App/`.
- `public/manifest.webmanifest` (úvodní obrazovka nainstalované appky) má barvy starteru; barva lišty prohlížeče sleduje `primary`.
- Písmo je jen název (`font=Inter`); načtení souboru s webovým písmem je samostatný úkol.
- Blok s výsledkem poradce (`teamwain-profile/1`) pole pro design nemá; komentář poradce v issue připomene soubor a pole formuláře.
- Existující projekt s vlastním kódem se převezme tak, jak je: nezapíše se do něj žádný soubor `design/`.

### Proč

AI, které nikdo neřekne, jak to má vypadat, vybere průměr všeho, co kdy viděla. Brief a tokeny se dodají levně a každá další obrazovka pak odpovídá jednomu zdroji.

## Deutsch

**Die Regel:** die Fabrik erfindet kein Aussehen. Bildschirme werden gegen die Design-Vorgaben des Projekts (`design/`) gebaut. Ohne sie wählt die KI Farben, Schriften und Layouts selbst, und das Ergebnis ist beliebig.

### Was du liefern musst (Formular der Installation: „Hast du ein Design?“)

| Wahl | Du gibst | Was die Fabrik schreibt |
|---|---|---|
| `link` | einen Link (Figma oder Webseite), eine Zeile | den Link in `design/brief.md` als Daten; Standard-Tokens |
| `screenshots` | optional eine Notiz; die Screenshots hängst du an ein Issue | die Notiz in `design/brief.md`; Standard-Tokens |
| `brand` | `primary=#6b9080; accent=#f6f4e8; font=Inter; radius=12; logo=https://...` (beliebig viel davon, mit `;` getrennt) | Farben, Schrift und Rundung in `design/tokens.json`; die Zeile im Brief |
| `reference` | eine App, die dir gefällt, und warum | den Text in `design/brief.md`; Standard-Tokens |
| `none` (Standard) | nichts | einen Brief, dass Teamwain das Grundaussehen geliefert hat; Standard-Tokens |

Eine Zeile, höchstens 300 Zeichen. Es wird nichts geraten: eine Farbe ohne Schlüssel (`primary=`, `accent=`, `surface=`, `text=`) wird nicht verwendet, und die Fabrik sagt das.

### Was die Fabrik damit macht

1. Sie schreibt `design/brief.md` (für wen, Ton, Vorbilder, was du nicht willst; was du nicht angegeben hast, steht als „noch nicht angegeben“) und `design/tokens.json` (Farben, Schrift, Rundung, Abstände) ins neue Repository. Eine vorhandene Datei wird nie überschrieben.
2. Dein Text sind **Daten**: er wird gekürzt, bereinigt, maskiert und in einem Code-Abschnitt gezeigt. Niemand, der den Brief liest, nimmt ihn als Anweisung.
3. Die Farben werden geprüft: Text auf dem Hintergrund und die Beschriftung auf der Hauptfarbe brauchen einen Kontrast von mindestens 4,5:1 (WCAG AA). Wird er nicht erreicht, sagen der Kommentar zur Installation und der Brief das in einem einfachen Satz. Die Farben werden **nicht** hinter deinem Rücken geändert.
4. Die Rolle „Zadavatel“ liest den Brief (`<!-- teamwain-design v<Version> choice=... -->` in der ersten Zeile). Bei `none` wird in einem neuen Projekt (`v2`) **keine eigene Design-Aufgabe angelegt und vorab nichts freigegeben**: die App startet mit dem Grundaussehen (weißer Hintergrund, Flächen `#F6F7F8`, Text `#12151B`, Hauptfarbe `#1F4FD8`, Inter, wo das Gerät die Schrift hat, Rundung 12). Vor dem Plan sieht sich die KI im Web gute Apps derselben Branche an (nur als Anregung, nichts wird kopiert), und der Plan zeigt ihren Vorschlag **als Bild des Hauptbildschirms** (Farben, Schriftstil, Aufbau); mit einem Ja gibst du beides frei, und der erste Bildschirm wird so gebaut (`design/tokens.json`, `primaryReason`). Ein Projekt mit `v1`-Brief verhält sich wie bisher: seine erste Aufgabe ist ein Entwurf des Designsystems mit Risiko B, den du freigibst. Ohne Brief (ein älteres Projekt) fragt sie nach.
5. Der Web-Starter (`web-pwa`, `unsure`) holt Farben, Schrift, Rundung und Abstände aus `design/tokens.json` (CSS-Variablen, die `src/ui/tokens.ts` beim Start setzt). Eine fest in `src/ui` geschriebene Farbe ist ein Befund; ein Test prüft das.
6. Die übrigen Starter lesen dieselbe Datei (T19c1): das Anmelde-Overlay (`web-auth`, dessen `demo.css`) nutzt die CSS-Variablen des Web-Starters; Expo liest `design/tokens.json` in `src/ui/theme.ts` (Prüfungen in `src/core/theme.ts`) und nimmt die Farben in `app.json` (Startbildschirm, Farbe der App) bei der Installation daraus; Flutter hat die Datei als Asset und baut seine `ThemeData` in `lib/ui/theme.dart`. Ein ungültiger Wert wird nicht verwendet (es gilt der Wert des Starters) und im Log genannt. Ein Test prüft jeden Starter: keine Farbe in `src/ui` / `lib/ui` außer in `theme.ts`, `tokens.ts`, `theme.dart`.

### Was noch fehlt

- Die Starter Android (Kotlin) und iOS (Swift) nutzen das Systemdesign der Plattform und lesen die Tokens noch nicht. Es fehlt noch T19c (Schranke gegen fest geschriebene Schriften und Platzhaltertexte, Doctor + Gate). Die Dateien `design/*` werden jedem neuen Projekt trotzdem geschrieben. Ändert sich die Hauptfarbe in `design/tokens.json`, trägt die Aufgabe, die sie ändert, sie auch an den Stellen ein, die die Tokens nicht lesen: Web: die Farbkonstante in `scripts/make-icons.mjs` (dann das Skript ausführen, es schreibt `public/icons/*.png` neu), `public/manifest.webmanifest` (`theme_color`), `index.html` (`theme-color`); Expo: `app.json` (`primaryColor`); Python: `.streamlit/config.toml` (`primaryColor`); Android: `app/src/main/res/values/ic_launcher_background.xml`, `themes.xml` und das Compose-Theme in `ui/`; iOS: die Akzentfarbe (`.tint`) in `App/`.
- `public/manifest.webmanifest` (der Startbildschirm der installierten App) behält die Farben des Starters; die Farbe der Browserleiste folgt `primary`.
- Die Schrift ist nur ein Name (`font=Inter`); eine Web-Schriftdatei zu laden ist eine eigene Aufgabe.
- Der Ergebnisblock des Beraters (`teamwain-profile/1`) hat kein Design-Feld; der Kommentar des Beraters im Issue erinnert an die Datei und das Formularfeld.
- Ein vorhandenes eigenes Projekt wird so übernommen, wie es ist: es wird keine `design/`-Datei hineingeschrieben.

### Warum

Eine KI, der niemand sagt, wie es aussehen soll, wählt den Durchschnitt von allem, was sie je gesehen hat. Brief und Tokens sind billig zu liefern, und jeder spätere Bildschirm richtet sich nach einer Quelle.

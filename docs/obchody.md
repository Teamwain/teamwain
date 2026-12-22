# Stores: the way to Google Play and the App Store / Obchody: cesta do Google Play a App Storu / Stores: der Weg zu Google Play und App Store

Languages: [English](#english) · [Čeština](#cestina) · [Deutsch](#deutsch)

Form: `templates/issue-forms/store-release.yml` (label `teamwain:store`); the bootstrap of the mobile profiles writes it as `.github/ISSUE_TEMPLATE/store-release.yml`. Source of the decision: `docs/rozhodnuti/2026-12-13-mobilni-appky.md` § 5 and § 6.6.

<a id="english"></a>
## English

**What the factory does and does not do.** The factory prepares the app (build, tests, texts, a checklist). It **never pays, never opens an account, never accepts a legal agreement and never sends an app to review.** Those steps are done by a person, and the checklist marks each one.

Facts below were checked on the official pages on 2026-12-15. Everything marked **check yourself** was not verified: look it up before you rely on it (rules and prices change).

### Google Play
1. **Account.** One-time registration fee **US$25**; cards: Mastercard, Visa, American Express, Discover (US only), Visa Electron (outside the US only); prepaid cards are not accepted. Google may ask for a government ID and a credit card, both in your legal name; with invalid data the fee is not refunded. Source: [Get started with Play Console](https://support.google.com/googleplay/android-developer/answer/6112435).
2. **Personal or organization account.** A personal account must also confirm access to an Android device with the Play Console mobile app before publishing. For an organization account **check yourself** what Google asks for (for example a D-U-N-S number: the page above does not mention it).
3. **Closed testing (personal accounts created after 13 November 2023).** A closed test with at least **12 testers**, each opted in **continuously for at least 14 days**; a tester who leaves earlier does not count. Then in Play Console: Dashboard → **Apply for production** (three sections: your closed test, your app, production readiness). Review usually takes seven days or less, sometimes longer; Production stays locked until the conditions are met. Source: [App testing requirements for new personal developer accounts](https://support.google.com/googleplay/android-developer/answer/14151465).
4. **Materials.** Icon, screenshots, short and long description, privacy policy address, the content and data-safety questionnaires: **check yourself** the current sizes and the questions in Play Console (not verified here).
5. **Review.** A person presses the send button in Play Console. The factory does not.

### App Store (Apple)
1. **Account.** Apple Developer Program: **99 USD per membership year** (local currency where available; prices may vary by region). You need an Apple Account with two-factor authentication and the legal age of majority in your region. An individual pays with their own credit card that can be charged in USD, otherwise enrollment is delayed and a copy of a photo ID is requested. Sources: [Enrollment](https://developer.apple.com/help/account/membership/program-enrollment/) (checked 2026-12-15), [Membership details](https://developer.apple.com/programs/whats-included/).
2. **Individual or organization.** An individual is listed as the seller under the legal name (no alias). An organization must be a legal entity, have a **D-U-N-S Number**, a person with legal authority, a work e-mail on its own domain and a public website; notarized documents may be requested. Source: the Enrollment page above.
3. **Waiting time.** How long the approval takes: **check yourself** (not stated on the pages above).
4. **Materials.** Screenshots (required sizes), description, keywords, privacy policy address, privacy answers ("App Privacy"), age rating, a test account for the reviewer if the app has a login: **check yourself** in App Store Connect (not verified here).
5. **Review.** A person submits the app for review in App Store Connect. The factory does not. How long the review takes: **check yourself**.

### Order that usually works
Open the accounts first (identity and payment take the longest) → start the Google closed test early (14 days cannot be shortened) → prepare texts, screenshots and the privacy policy while you wait → submit → answer review questions. Open the issue form **Release to the stores** in your repository and tick the boxes one by one.

<a id="cestina"></a>
## Čeština

**Co Teamwain dělá a nedělá.** Teamwain připraví appku (build, testy, texty, checklist). **Nikdy neplatí, nezakládá účty, nepřijímá právní podmínky a neodesílá appku do review.** To dělá člověk a checklist každý takový krok označuje.

Níže uvedená fakta byla ověřena na oficiálních stránkách dne 15. 12. 2026. Co je označené **ověř si**, ověřené není: najdi si to, než se na to spolehneš (pravidla i ceny se mění).

### Google Play
1. **Účet.** Jednorázový registrační poplatek **25 USD**; karty: Mastercard, Visa, American Express, Discover (jen USA), Visa Electron (jen mimo USA); předplacené karty se nepřijímají. Google může chtít doklad totožnosti a kreditní kartu, oboje na tvé zákonné jméno; při neplatných údajích se poplatek nevrací. Zdroj: [Get started with Play Console](https://support.google.com/googleplay/android-developer/answer/6112435).
2. **Osobní nebo organizační účet.** Osobní účet musí před zveřejněním ještě potvrdit přístup k zařízení s Androidem přes mobilní aplikaci Play Console. U organizačního účtu **ověř si**, co Google chce (například číslo D-U-N-S: výše uvedená stránka ho nezmiňuje).
3. **Uzavřené testování (osobní účty založené po 13. 11. 2023).** Uzavřený test s alespoň **12 testery**, každý přihlášený **nepřetržitě alespoň 14 dní**; tester, který odejde dřív, se nepočítá. Pak v Play Console: Dashboard → **Apply for production** (tři sekce: tvůj uzavřený test, tvoje appka, připravenost na produkci). Posouzení obvykle trvá sedm dní nebo méně, někdy déle; Production zůstává zamčená, dokud podmínky nejsou splněné. Zdroj: [App testing requirements for new personal developer accounts](https://support.google.com/googleplay/android-developer/answer/14151465).
4. **Podklady.** Ikona, screenshoty, krátký a dlouhý popis, adresa zásad soukromí, dotazníky o obsahu a bezpečnosti dat: **ověř si** aktuální rozměry a otázky v Play Console (tady neověřeno).
5. **Review.** Tlačítko odeslat v Play Console mačká člověk. Teamwain ne.

### App Store (Apple)
1. **Účet.** Apple Developer Program: **99 USD za rok členství** (v místní měně tam, kde je dostupná; ceny se mohou lišit podle regionu). Potřebuješ Apple Account s dvoufázovým ověřením a zákonnou plnoletost ve svém regionu. Jednotlivec platí vlastní kreditní kartou, kterou jde zatížit v USD, jinak se zápis zdrží a Apple si vyžádá kopii dokladu s fotografií. Zdroje: [Enrollment](https://developer.apple.com/help/account/membership/program-enrollment/) (ověřeno 15. 12. 2026), [Membership details](https://developer.apple.com/programs/whats-included/).
2. **Jednotlivec nebo organizace.** Jednotlivec je prodejcem pod svým zákonným jménem (žádná přezdívka). Organizace musí být právnická osoba, mít **číslo D-U-N-S**, osobu s právním oprávněním, pracovní e-mail na vlastní doméně a veřejný web; mohou chtít notářsky ověřené dokumenty. Zdroj: stránka Enrollment výše.
3. **Doba čekání.** Jak dlouho schválení trvá: **ověř si** (výše uvedené stránky to neuvádějí).
4. **Podklady.** Screenshoty (požadované rozměry), popis, klíčová slova, adresa zásad soukromí, odpovědi o soukromí („App Privacy“), věkové hodnocení, testovací účet pro recenzenta, když appka má přihlášení: **ověř si** v App Store Connect (tady neověřeno).
5. **Review.** Appku do review odesílá člověk v App Store Connect. Teamwain ne. Jak dlouho review trvá: **ověř si**.

### Pořadí, které obvykle funguje
Nejdřív založ účty (ověření totožnosti a platba trvají nejdéle) → s uzavřeným testem na Google začni brzy (14 dní se zkrátit nedá) → texty, screenshoty a zásady soukromí připravuj během čekání → odešli → odpovídej na dotazy recenzentů. Ve svém repozitáři otevři formulář **Release to the stores** a odškrtávej políčka jedno po druhém.

<a id="deutsch"></a>
## Deutsch

**Was die Fabrik tut und nicht tut.** Die Fabrik bereitet die App vor (Build, Tests, Texte, Checkliste). Sie **bezahlt nie, eröffnet nie Konten, akzeptiert nie rechtliche Bedingungen und schickt nie eine App zur Prüfung.** Das macht ein Mensch; die Checkliste kennzeichnet jeden solchen Schritt.

Die folgenden Angaben wurden am 15.12.2026 auf den offiziellen Seiten geprüft. Was mit **selbst prüfen** markiert ist, wurde nicht geprüft: schau nach, bevor du dich darauf verlässt (Regeln und Preise ändern sich).

### Google Play
1. **Konto.** Einmalige Registrierungsgebühr **25 US-Dollar**; Karten: Mastercard, Visa, American Express, Discover (nur USA), Visa Electron (nur außerhalb der USA); Prepaid-Karten werden nicht akzeptiert. Google kann einen amtlichen Ausweis und eine Kreditkarte verlangen, beide auf deinen rechtlichen Namen; bei ungültigen Angaben wird die Gebühr nicht erstattet. Quelle: [Get started with Play Console](https://support.google.com/googleplay/android-developer/answer/6112435).
2. **Privat- oder Organisationskonto.** Ein privates Konto muss vor der Veröffentlichung zusätzlich den Zugriff auf ein Android-Gerät mit der Play-Console-App bestätigen. Bei einem Organisationskonto **selbst prüfen**, was Google verlangt (zum Beispiel eine D-U-N-S-Nummer: die genannte Seite erwähnt sie nicht).
3. **Geschlossener Test (private Konten, erstellt nach dem 13.11.2023).** Ein geschlossener Test mit mindestens **12 Testern**, jeder **durchgehend mindestens 14 Tage** angemeldet; wer früher aussteigt, zählt nicht. Danach in der Play Console: Dashboard → **Apply for production** (drei Abschnitte: dein geschlossener Test, deine App, Produktionsreife). Die Prüfung dauert meist sieben Tage oder weniger, manchmal länger; Production bleibt gesperrt, bis die Bedingungen erfüllt sind. Quelle: [App testing requirements for new personal developer accounts](https://support.google.com/googleplay/android-developer/answer/14151465).
4. **Unterlagen.** Icon, Screenshots, Kurz- und Langbeschreibung, Adresse der Datenschutzerklärung, Fragebögen zu Inhalt und Datensicherheit: **selbst prüfen** (aktuelle Größen und Fragen in der Play Console; hier nicht geprüft).
5. **Prüfung.** Den Senden-Knopf in der Play Console drückt ein Mensch. Die Fabrik nicht.

### App Store (Apple)
1. **Konto.** Apple Developer Program: **99 USD pro Mitgliedsjahr** (in lokaler Währung, wo verfügbar; Preise können je nach Region abweichen). Du brauchst einen Apple-Account mit Zwei-Faktor-Authentifizierung und die Volljährigkeit in deiner Region. Eine Einzelperson zahlt mit der eigenen Kreditkarte, die in USD belastet werden kann; sonst verzögert sich die Anmeldung und eine Kopie des Fotoausweises wird verlangt. Quellen: [Enrollment](https://developer.apple.com/help/account/membership/program-enrollment/) (geprüft am 15.12.2026), [Membership details](https://developer.apple.com/programs/whats-included/).
2. **Einzelperson oder Organisation.** Eine Einzelperson steht unter dem rechtlichen Namen als Verkäufer (kein Alias). Eine Organisation muss eine juristische Person sein, eine **D-U-N-S-Nummer**, eine vertretungsberechtigte Person, eine Firmen-E-Mail auf eigener Domain und eine öffentliche Website haben; notariell beglaubigte Unterlagen können verlangt werden. Quelle: die Enrollment-Seite oben.
3. **Wartezeit.** Wie lange die Freigabe dauert: **selbst prüfen** (auf den genannten Seiten nicht angegeben).
4. **Unterlagen.** Screenshots (verlangte Größen), Beschreibung, Schlüsselwörter, Adresse der Datenschutzerklärung, Datenschutzangaben („App Privacy“), Altersfreigabe, ein Testkonto für die Prüfenden, wenn die App eine Anmeldung hat: **selbst prüfen** in App Store Connect (hier nicht geprüft).
5. **Prüfung.** Die App zur Prüfung sendet ein Mensch in App Store Connect. Die Fabrik nicht. Wie lange die Prüfung dauert: **selbst prüfen**.

### Reihenfolge, die meist funktioniert
Zuerst die Konten eröffnen (Identitätsprüfung und Zahlung dauern am längsten) → den geschlossenen Test bei Google früh starten (14 Tage lassen sich nicht verkürzen) → Texte, Screenshots und Datenschutzerklärung während des Wartens vorbereiten → senden → Fragen der Prüfenden beantworten. Öffne in deinem Repository das Formular **Release to the stores** und hake die Kästchen nacheinander ab.

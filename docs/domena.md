# Vlastní doména · Custom domain · Eigene Domain

T18c (#358). Adaptér `deploy: pages` zveřejňuje web na `https://<owner>.github.io/<repo>/`. Tady je, jak z toho udělat `mojeappka.cz`.
The `pages` deploy adapter publishes your site at `https://<owner>.github.io/<repo>/`. This is how to make it `myapp.com`.
Der Deploy-Adapter `pages` veröffentlicht deine Website unter `https://<owner>.github.io/<repo>/`. So wird daraus `meineapp.de`.

- [Česky](#česky)
- [English](#english)
- [Deutsch](#deutsch)
- [Zdroj a datum ověření · Source · Quelle](#zdroj-a-datum-ověření--source--quelle)

---

## Česky

### Co potřebuješ

Doménu (třeba `mojeappka.cz`), kterou si koupíš u libovolného registrátora, a přístup k jejímu nastavení DNS (tabulka záznamů, kde říkáš, kam doména vede). Zbytek je jedna řádka v konfiguraci a tři kliknutí na GitHubu.

### Krok 1: napiš doménu do konfigurace

V `teamwain.config.json`:

```json
"adapterOptions": {
  "deploy-pages": { "domain": "mojeappka.cz" }
}
```

Jen název malými písmeny: bez `https://`, bez lomítka, bez portu, bez hvězdičky. `www.mojeappka.cz` je také v pořádku. Špatný zápis odmítne `teamwain doctor` i samotné nasazení.

Po dalším zveřejnění webu Teamwain přidá do webu soubor `CNAME` s tvojí doménou. Bez domény se zveřejňovaný web nezmění ani o bajt.

### Krok 2: nastav DNS u registrátora

Podle toho, jaké jméno chceš:

| Chceš | Typ záznamu | Hodnota |
| --- | --- | --- |
| `mojeappka.cz` (bez `www`, tzv. apex) | **A**, čtyři záznamy | `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153` |
| totéž pro IPv6 (volitelné) | **AAAA**, čtyři záznamy | `2606:50c0:8000::153`, `2606:50c0:8001::153`, `2606:50c0:8002::153`, `2606:50c0:8003::153` |
| `www.mojeappka.cz` (nebo jiná poddoména) | **CNAME**, jeden záznam | `<owner>.github.io` (jen jméno vlastníka repozitáře, **bez** názvu repozitáře) |

Nejjednodušší je nastavit obojí: `www` jako CNAME a hlavní jméno jako čtyři záznamy A. GitHub pak přesměruje jedno na druhé. Rozšíření DNS po světě může trvat až 24 hodin, většinou je to rychlejší.

### Krok 3: zadej doménu na GitHubu (jednou, ručně)

Settings → Pages → **Custom domain** → napiš doménu a ulož: `https://github.com/<owner>/<repo>/settings/pages`.

Proč ručně, když Teamwain soubor `CNAME` zapisuje? Web zveřejňovaný workflow (což dělá `deploy-pages.yml`) soubor `CNAME` **ignoruje** a nepotřebuje ho; doménu si GitHub bere z nastavení. Soubor se zapisuje podle zadání a neškodí, ale rozhodující je políčko v nastavení.

### Krok 4: zapni HTTPS

Na stejné stránce zaškrtni **Enforce HTTPS**. GitHub nejdřív vystaví certifikát; než se políčko dá zaškrtnout, může to trvat až 24 hodin po správném DNS. Neklikej na nic jiného, jen počkej.

### Jak poznáš, že to funguje

- `teamwain doctor --online` zkontroluje (jen čtením): že DNS míří na GitHub Pages, že GitHub doménu zná a že je vynucené HTTPS. Každou chybu napíše lidsky a řekne, co udělat. „Ještě žádný záznam“ je jen varování (DNS se může šířit), „míří jinam“ je chyba.
- Karta **Vlastní doména** v pulpitu ukazuje jedno z: ✅ funguje · DNS není nastavené · doména není zadaná na GitHubu · chybí vynucené HTTPS · DNS je v pořádku, HTTPS se odtud nedá ověřit · nelze zjistit.

### Dobré vědět

- Doporučuje se také ověřit doménu na úrovni účtu GitHub (Settings → Pages → Add a domain). Chrání před tím, že by někdo cizí tvoji doménu přivlastnil, když ji jednou přestaneš používat.
- Nikdy nenastavuj DNS na `*.github.io` s názvem repozitáře ani na adresu z nastavení Pages typu `*.pages.github.io`; použij `<owner>.github.io`.
- Doménu z konfigurace vymažeš a web se vrátí na adresu `github.io`; v DNS a v nastavení Pages ji pak odeber také.

---

## English

### What you need

A domain (say `myapp.com`) bought from any registrar, and access to its DNS settings (the table of records that says where the domain leads). The rest is one line in the config and three clicks on GitHub.

### Step 1: put the domain into the config

In `teamwain.config.json`:

```json
"adapterOptions": {
  "deploy-pages": { "domain": "myapp.com" }
}
```

Just the name in lowercase: no `https://`, no slash, no port, no asterisk. `www.myapp.com` is fine too. A wrong value is refused by `teamwain doctor` and by the deploy itself.

With the next publication the factory adds a file `CNAME` with your domain to the site. Without a domain the published site does not change by one byte.

### Step 2: set DNS at your registrar

Depending on the name you want:

| You want | Record type | Value |
| --- | --- | --- |
| `myapp.com` (no `www`, the "apex") | **A**, four records | `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153` |
| the same for IPv6 (optional) | **AAAA**, four records | `2606:50c0:8000::153`, `2606:50c0:8001::153`, `2606:50c0:8002::153`, `2606:50c0:8003::153` |
| `www.myapp.com` (or another subdomain) | **CNAME**, one record | `<owner>.github.io` (only the owner of the repository, **without** the repository name) |

The easiest is to set both: `www` as a CNAME and the bare name as the four A records. GitHub then redirects one to the other. DNS can take up to 24 hours to spread around the world, usually it is quicker.

### Step 3: enter the domain at GitHub (once, by hand)

Settings → Pages → **Custom domain** → type the domain and save: `https://github.com/<owner>/<repo>/settings/pages`.

Why by hand, when the factory writes the `CNAME` file? A site published by a workflow (which is what `deploy-pages.yml` does) **ignores** the `CNAME` file and does not need it; GitHub takes the domain from the settings. The file is written as specified and does no harm, but the field in the settings is what counts.

### Step 4: switch HTTPS on

On the same page tick **Enforce HTTPS**. GitHub first issues the certificate; the box can take up to 24 hours to become available after the DNS is right. Do nothing else, just wait.

### How you know it works

- `teamwain doctor --online` checks (read-only): that DNS leads to GitHub Pages, that GitHub knows the domain and that HTTPS is enforced. Every problem is explained in plain words with what to do. "No record yet" is only a warning (DNS may still be spreading), "points elsewhere" is an error.
- The card **Custom domain** on the dashboard shows one of: ✅ works · DNS not set yet · domain not entered at GitHub · HTTPS not enforced · DNS is fine, HTTPS cannot be checked from here · cannot be checked.

### Good to know

- It is also recommended to verify the domain at the level of your GitHub account (Settings → Pages → Add a domain). It stops a stranger from taking over your domain once you stop using it.
- Never point DNS at `*.github.io` with the repository name, or at the `*.pages.github.io` address shown in the Pages settings; use `<owner>.github.io`.
- If you delete the domain from the config, the site goes back to its `github.io` address; remove it from DNS and from the Pages settings as well.

---

## Deutsch

### Was du brauchst

Eine Domain (zum Beispiel `meineapp.de`) von einem beliebigen Anbieter und Zugriff auf deren DNS-Einstellungen (die Tabelle der Einträge, die sagt, wohin die Domain führt). Der Rest ist eine Zeile in der Konfiguration und drei Klicks auf GitHub.

### Schritt 1: Domain in die Konfiguration schreiben

In `teamwain.config.json`:

```json
"adapterOptions": {
  "deploy-pages": { "domain": "meineapp.de" }
}
```

Nur der Name in Kleinbuchstaben: ohne `https://`, ohne Schrägstrich, ohne Port, ohne Stern. `www.meineapp.de` geht auch. Einen falschen Wert lehnen `teamwain doctor` und das Deployen selbst ab.

Bei der nächsten Veröffentlichung legt die Fabrik eine Datei `CNAME` mit deiner Domain in die Website. Ohne Domain ändert sich die veröffentlichte Website um kein Byte.

### Schritt 2: DNS beim Anbieter einstellen

Je nachdem, welchen Namen du willst:

| Du willst | Eintragstyp | Wert |
| --- | --- | --- |
| `meineapp.de` (ohne `www`, die „Apex“-Domain) | **A**, vier Einträge | `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153` |
| dasselbe für IPv6 (optional) | **AAAA**, vier Einträge | `2606:50c0:8000::153`, `2606:50c0:8001::153`, `2606:50c0:8002::153`, `2606:50c0:8003::153` |
| `www.meineapp.de` (oder eine andere Subdomain) | **CNAME**, ein Eintrag | `<owner>.github.io` (nur der Besitzer des Repositorys, **ohne** den Repository-Namen) |

Am einfachsten richtest du beides ein: `www` als CNAME und den Namen ohne `www` als vier A-Einträge. GitHub leitet dann das eine auf das andere um. Bis sich das DNS weltweit verbreitet hat, können bis zu 24 Stunden vergehen, meist geht es schneller.

### Schritt 3: Domain bei GitHub eintragen (einmal, von Hand)

Settings → Pages → **Custom domain** → Domain eintippen und speichern: `https://github.com/<owner>/<repo>/settings/pages`.

Warum von Hand, wenn die Fabrik die Datei `CNAME` schreibt? Eine per Workflow veröffentlichte Website (das macht `deploy-pages.yml`) **ignoriert** die Datei `CNAME` und braucht sie nicht; GitHub nimmt die Domain aus den Einstellungen. Die Datei wird wie vorgegeben geschrieben und schadet nicht, entscheidend ist aber das Feld in den Einstellungen.

### Schritt 4: HTTPS einschalten

Setze auf derselben Seite den Haken bei **Enforce HTTPS**. GitHub stellt zuerst das Zertifikat aus; bis das Kästchen auswählbar ist, können nach korrektem DNS bis zu 24 Stunden vergehen. Mach nichts anderes, warte einfach.

### Woran du siehst, dass es klappt

- `teamwain doctor --online` prüft (nur lesend): ob das DNS auf GitHub Pages zeigt, ob GitHub die Domain kennt und ob HTTPS erzwungen ist. Jedes Problem wird verständlich erklärt, mit dem, was zu tun ist. „Noch kein Eintrag“ ist nur eine Warnung (das DNS verbreitet sich vielleicht noch), „zeigt woandershin“ ist ein Fehler.
- Die Karte **Eigene Domain** im Dashboard zeigt eines von: ✅ funktioniert · DNS noch nicht eingestellt · Domain bei GitHub nicht eingetragen · HTTPS nicht erzwungen · DNS in Ordnung, HTTPS von hier nicht prüfbar · nicht prüfbar.

### Gut zu wissen

- Empfohlen ist außerdem, die Domain auf Ebene deines GitHub-Kontos zu verifizieren (Settings → Pages → Add a domain). Das verhindert, dass jemand Fremdes deine Domain übernimmt, wenn du sie einmal nicht mehr nutzt.
- Richte das DNS nie auf `*.github.io` mit dem Repository-Namen oder auf die in den Pages-Einstellungen angezeigte Adresse `*.pages.github.io`; nimm `<owner>.github.io`.
- Löschst du die Domain aus der Konfiguration, ist die Website wieder unter ihrer `github.io`-Adresse erreichbar; entferne die Domain dann auch im DNS und in den Pages-Einstellungen.

---

## Zdroj a datum ověření · Source · Quelle

Adresy (4× A, 4× AAAA), cíl záznamu CNAME, věta o ignorovaném souboru `CNAME` při nasazení workflow a postup pro HTTPS vycházejí z oficiální stránky GitHub Docs
„Managing a custom domain for your GitHub Pages site“ (<https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site>).
Ověřeno 14. 12. 2026; čtená kopie stránky pochází z 12. 11. 2026. Adresy se mohou změnit: před větší změnou je znovu porovnej se stránkou. V kódu jsou na jednom místě (`adapters/deploy-pages/lib/domain.mjs`).

The addresses (4× A, 4× AAAA), the CNAME target, the sentence about the ignored `CNAME` file when publishing from a workflow and the HTTPS steps come from the official GitHub Docs page above.
Checked on 14 Dec 2026; the copy of the page that was read is dated 12 Nov 2026. Addresses may change: compare them with the page again before a bigger change. In the code they live in one place (`adapters/deploy-pages/lib/domain.mjs`).

Die Adressen (4× A, 4× AAAA), das CNAME-Ziel, der Satz über die ignorierte Datei `CNAME` bei Workflow-Veröffentlichung und die HTTPS-Schritte stammen von der oben genannten offiziellen GitHub-Docs-Seite.
Geprüft am 14.12.2026; die gelesene Kopie der Seite stammt vom 12.11.2026. Adressen können sich ändern: Vergleiche sie vor einer größeren Änderung erneut mit der Seite. Im Code stehen sie an einer Stelle (`adapters/deploy-pages/lib/domain.mjs`).

# teamwain-start — tvůj vlastní softwarový tým ve 4 krocích

> **Přišel jsi sem z Teamwainu?** Projekt je založený a na téhle stránce už nic nedělej. **[Zpátky do Teamwainu](https://start.teamwain.app)** — ve stejném prohlížeči naváže tam, kde jsi skončil, a provede tě zbytkem.

Tenhle repozitář je **šablona**. Za pár minut udělá z prázdného repozitáře na GitHubu malý *softwarový tým*:
napíšeš, co chceš, AI sessions odvedou práci a do projektu se nic nedostane bez tvého souhlasu. Terminál nepotřebuješ.

[English](README.md) · [Deutsch](README.de.md)

## 4 kroky bez start.teamwain.app

**1. Klikni na „Use this template“.**
Vpravo nahoře na téhle stránce je zelené tlačítko **Use this template**. Nabídne dvě volby: vyber **Create a new repository** (ne *Open in a codespace* — to je pro programátory). Vyber název a potvrď. Pro firemní nebo osobní data zvol soukromé repo (**Private**). Na bezplatném GitHubu u něj appku otevřeš odkazem pod změnou, uložíš jako soubor, nebo jí dáš stálou adresu na vlastním bezplatném účtu u Cloudflare (níž). Pulpit a adresu přímo na GitHubu má až placený.
Máš vlastní kopii. Zatím se nic neděje.

**2. Vyplň formulář.**
V novém repozitáři otevři **Issues** → **New issue** → **__FORM_NAME__** → **Get started**. Jsou tam tři otázky a jedno nepovinné pole „Výsledek poradce“; výchozí hodnoty stačí, můžeš rovnou dát **Submit new issue**. Nevíš ještě, co stavět? Podívej se níže na „Nevíš, co postavit?“ a výsledek vlož do toho pole.
Nepiš do něj žádné heslo ani klíč.

**3. Vlož jeden token.**
Za minutu dvě Teamwain napíše komentář pod tvé issue a založí druhé issue, **checklist**. Pro tebe jsou v něm dva řádky. První: v Claude založ **jednu** Routine (zastane všechny role: implementátora, recenzenta i zadavatele) a její id a token vlož do **jednoho tajemství repozitáře** `TEAMWAIN_DISPATCH_ENV` (řádek odkazuje na stránku). To je jediné, co píšeš ty; klíč nikdy nepoputuje přes issue.
Všechno ostatní v checklistu se odškrtává samo. Řádky označené ⚪ jsou volitelné zabezpečení navíc pro pokročilé (například chráněná prostředí) a nepočítají se: Teamwain běží i bez nich.

**4. Zamkni hlavní větev.**
Druhý řádek checklistu. Stačí to jednou a změny se pak do projektu dostanou jen přes kontrolu, ani AI ji omylem nepřeskočí. Udělej to až po instalaci. Stáhni si [připravený soubor](https://github.com/__SLUG__/blob/__REF__/templates/setup/main-lock.json) (tlačítko **Download raw file**), v projektu otevři **Settings** → **Rules** → **Rulesets**, zvol **New ruleset** → **Import a ruleset**, vyber ten soubor a dole stiskni **Create**.
U soukromého projektu to na bezplatném GitHubu nejde, proto je tam tenhle krok nepovinný.

## Jak si appku prohlédnout na svém počítači

Nejjednodušší je otevřít projekt v [start.teamwain.app](https://start.teamwain.app) v části **Moje appky**. Novou appku bez přihlašování a společných dat si tam uložíš jako jeden soubor, nebo jí krok za krokem dáš stálou adresu na vlastním bezplatném účtu u Cloudflare. Kdo adresu zná, appku otevře, tvoje zápisy ale neuvidí. Soubor, mobil a ikona na iPhonu mají každý své vlastní zápisy.

Jen k prohlédnutí: pod změnou, kterou jsi přijal nebo o které rozhoduješ, najdeš v komentáři **Otevřít appku** (soukromý projekt), nebo její adresu. Appku si můžeš také spustit přímo na svém počítači, jakmile je instalace hotová (web i mobilní appku). Nepotřebuješ placený GitHub ani adresu na internetu a nikdo jiný appku neuvidí.

1. Nainstaluj **Node.js**: otevři https://nodejs.org, stáhni verzi označenou **LTS** a proklikej instalaci. Stačí to jednou.
2. Na hlavní stránce svého projektu na GitHubu stiskni zelené tlačítko **Code** → **Download ZIP**. Stažený soubor rozbal (ve Windows pravým tlačítkem → **Extrahovat vše**).
3. Otevři rozbalenou složku, tu, ve které je soubor `package.json`, a v ní okno pro příkazy. Windows: klikni do řádku s adresou složky, napiš `cmd` a stiskni Enter. Mac: klikni na složku pravým tlačítkem → **Služby** → **Nový terminál ve složce**.
4. Napiš první příkaz, stiskni Enter a počkej, až skončí (minutu dvě):

   ```
   npm install
   ```

5. Napiš druhý příkaz a stiskni Enter:

   ```
   npm run dev
   ```

6. Otevři v prohlížeči http://localhost:5173, tam je tvoje appka. Když okno za slovem `Local:` ukáže jinou adresu, použij tu.

Okno s příkazy nech při prohlížení otevřené, zavřením se appka vypne. Stažená kopie se sama neaktualizuje: po změně stáhni projekt znovu a zopakuj kroky 2 až 6.

## Nevíš, co postavit?

Otevři prompt poradce ([česky](https://github.com/__SLUG__/blob/__REF__/templates/advisor/prompt.cs.md), [English](https://github.com/__SLUG__/blob/__REF__/templates/advisor/prompt.en.md), [Deutsch](https://github.com/__SLUG__/blob/__REF__/templates/advisor/prompt.de.md)), dej **Copy raw file** a vlož ho do nového chatu s Claude nebo ChatGPT (nástroje nejsou potřeba). Zeptá se nejvýš na 8 srozumitelných věcí (kdo appku použije, na čem, zda musí být v obchodě, kolik chceš platit), doporučí nejjednodušší vhodný druh appky a skončí blokem. Celý ten blok vlož do pole **Výsledek poradce** ve formuláři. Prázdné pole je v pořádku: Teamwain pak začne nejjednodušším druhem, webovou appkou, a později to můžeš změnit.

## Tvůj pulpit

Stránka s průvodcem, živým checklistem a tím, co právě dělá AI, na adrese `https://<tvoje-jmeno-na-githubu>.github.io/<tvuj-repozitar>/teamwain/` (objeví se, jakmile se web zveřejní na GitHub Pages). Odkaz najdeš v komentáři Teamwain pod formulářem. S terminálem otevře tutéž stránku `npx github:teamwain/teamwain ui` na http://localhost:3000.

## Kdo co dělá a proč

- 🤖 **Teamwain (GitHub Actions)** vytvoří soubory, štítky a pravidla projektu a napíše checklist. Používá jen token, který GitHub dává workflowu.
- 🧠 **AI sessions (Claude)** vezmou úkol z issue, napíšou kód do draft pull requestu a sepíšou report. Nikdy nic neslučují.
- 👤 **Ty** rozhoduješ: zadáváš úkoly a slučuješ. A uděláš dvě věci, které token workflowu dělat nesmí: uložíš svůj token do Claude a zamkneš hlavní větev. Je to záměr: klíč nikdy nepoputuje přes issue a Teamwain nemá právo správce.

Máš nápad? **Issues** → **New issue** → **Co má appka umět?**. Role „Zadavatel“ z něj udělá malé úkoly pro AI a v komentáři ti řekne, jak nápad rozdělila (nebo se jednou zeptá, je-li nápad nejasný). Úkol, který sahá na něco citlivého (přihlašování, platby, nastavení Teamwain), čeká, dokud mu nedáš štítek `prompt:pripraveno`.

## Omezení první verze

- Práci dělá **Claude (Routines)**. ChatGPT / Codex a GitHub Copilot v téhle šabloně zatím nejsou: potřebují hodnoty, které začátečník v tuhle chvíli nemá. Použij pro ně klasickou instalaci příkazem `teamwain setup`.
- Zapnuté jsou jen dvě role AI: **implementátor** a **recenzent** změn s nízkým rizikem. Opravář, dorovnání a hlídka jsou vypnuté (`"enabled": false` v `deploy/dispatch.json`); později zapneš změnou toho jednoho řádku.
- Nasazování (Firebase a další) je vypnuté. Teamwain jen staví, testuje a reviduje.
- Šablona je připnutá na Teamwain **__REF__**. Nová verze šablony tvůj repozitář nezmění. Na novější Teamwain přejdeš tlačítkem **Aktualizovat** v [start.teamwain.app](https://start.teamwain.app), podle kroků „Aktualizace bez terminálu“ v poznámkách k nové verzi (Releases, odkaz je níž), nebo jedním příkazem (`teamwain sync`).

Teamwain samotný: https://github.com/__SLUG__

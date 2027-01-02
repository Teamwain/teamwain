// T224 (#1473): the earlier wordings of the checklist items. `keepManualTicks` (checklist.mjs) finds the tick of a person in the checklist issue by the exact text, and an issue written by an older version still has the old one.
// Changing the `overview.item.<key>.what` of an item (in locales/)? Add the wording of the last release here, in the same language; never edit or delete one that is listed.
// The key is the one of the catalog (`<id>` or `<id>.<variant>`); an item with a text of its own (`textKey`: the start modes, T232) has that whole key. These are data that are looked up, never shown to anyone: they keep the informal address of version 0.8.0.

export const OLD_WHAT = Object.freeze({
  cs: {
    'step-secrets': ['Tokeny a tajemství uložíš do GitHub environmentů (hodnotu napíšeš ty).'],
    'github-admin': ['Máš admin práva k repozitáři a Actions smí běžet.'],
    routines: ['Routine pro každou roli vytvoříš v Claude a zapíšeš jejich id.'],
    'merge-pr': ['Sloučíš instalační PR.'],
    'step-ruleset.beginner': ['Zamkneš hlavní větev projektu: stáhni si připravený soubor `main-lock.json`, na stránce pravidel projektu zvol „New ruleset“ → „Import a ruleset“, vyber ho a dole stiskni „Create“.'],
    'step-ruleset.blocked': ['Oprav zámek hlavní větve: čeká na kontrolu, která u tebe neběží, takže nepůjde sloučit žádná změna. Na stránce pravidel projektu smaž pravidlo, ve kterém je `brana/check-full`, pak zvol „New ruleset“ → „Import a ruleset“, vyber připravený soubor `main-lock.json` a stiskni „Create“.'],
    'step-ruleset.unsure': ['Ověř zámek hlavní větve, nic nemaž: zkus sloučit hotovou změnu. Když to jde, je všechno v pořádku a tenhle krok můžeš odškrtnout.'],
    'routines.beginner': ['V Claude vytvoříš JEDNU Routine (zastane všechny role: implementátora, recenzenta i zadavatele) a její id a token vložíš do JEDNOHO repozitářového tajemství `TEAMWAIN_DISPATCH_ENV`.'],
    'finish-with-claude': ['V Claude dokončíš nastavení tlačítkem „Dokončit s Claude“ (Enter a potvrdit 2–3 kartičky); hotovo je po prvním běhu.'],
    'finish-with-codex': ['Nastavení dokončíš tlačítkem „Dokončit s ChatGPT“: otevře „Codex login“ ve tvém repozitáři; stiskni Run workflow, otevři odkaz ze souhrnu běhu a přihlas se do ChatGPT. Hotovo je, když je přihlášení uložené.'],
    'finish-with-copilot': ['Nastavení dokončíš tlačítkem „Dokončit s Copilotem“: otevře nastavení Copilot agenta ve tvém repozitáři; agenta zapni. Hotovo je po prvním běhu.'],
    'merge-pr.beginner': ['Přišla-li instalace jako pull request (hlavní větev už má pravidla), sloučíš ho; jinak Teamwain zapsala rovnou do hlavní větve a tohle je hotové.'],
    'step-pages': ['GitHub Pages se zapnou (zdroj: GitHub Actions), aby tvoje appka i pulpit dostaly adresu.'],
    'github-token': ['Volitelně přidáš čtecí token GitHubu jako tajemství repozitáře `TEAMWAIN_DISPATCH_GITHUB_TOKEN`.'],
    'setup.startMode.item.person-start': ['Pošli první zprávu do ChatGPT'],
    'setup.startMode.item.github-automation': ['Založ na GitHubu automatizaci pro Copilota'],
  },
  de: {
    'step-secrets': ['Du hinterlegst Tokens und Secrets in den GitHub-Environments (den Wert tippst du selbst ein).'],
    'github-admin': ['Du hast Admin-Rechte für das Repository und Actions dürfen laufen.'],
    routines: ['Du legst in Claude pro Rolle eine Routine an und notierst ihre IDs.'],
    'merge-pr': ['Du mergst den Installations-PR.'],
    'step-ruleset.beginner': ['Du sperrst den Haupt-Branch des Projekts: Lade die fertige Datei `main-lock.json` herunter, wähle auf der Regelseite des Projekts „New ruleset“ → „Import a ruleset“, wähle die Datei aus und drücke unten „Create“.'],
    'step-ruleset.blocked': ['Repariere die Sperre des Haupt-Branches: Sie wartet auf eine Prüfung, die in deinem Projekt nicht läuft, also lässt sich keine Änderung zusammenführen. Lösche auf der Regelseite des Projekts die Regel, in der `brana/check-full` steht, wähle dann „New ruleset“ → „Import a ruleset“, wähle die fertige Datei `main-lock.json` aus und drücke „Create“.'],
    'step-ruleset.unsure': ['Prüfe die Sperre des Haupt-Branches, lösche nichts: Versuche, eine fertige Änderung zusammenzuführen. Klappt es, ist alles in Ordnung und du kannst diesen Schritt abhaken.'],
    'routines.beginner': ['Du legst in Claude EINE Routine an (sie übernimmt alle Rollen: Implementer, Reviewer, Task giver) und fügst ihre ID und ihr Token in EIN Repository-Secret `TEAMWAIN_DISPATCH_ENV` ein.'],
    'finish-with-claude': ['Du schließt die Einrichtung in Claude mit „Mit Claude abschließen“ ab (Enter drücken, 2–3 Karten bestätigen); erledigt ist es nach dem ersten Lauf.'],
    'finish-with-codex': ['Du schließt die Einrichtung mit dem Knopf „Mit ChatGPT abschließen“ ab: Er öffnet „Codex login“ in deinem Repository; drück Run workflow, öffne den Link aus der Zusammenfassung des Laufs und melde dich bei ChatGPT an. Erledigt, sobald die Anmeldung gespeichert ist.'],
    'finish-with-copilot': ['Du schließt die Einrichtung mit dem Knopf „Mit Copilot abschließen“ ab: Er öffnet die Einstellungen des Copilot-Agenten in deinem Repository; schalte den Agenten ein. Erledigt nach dem ersten Lauf.'],
    'merge-pr.beginner': ['Wenn die Installation als Pull Request kam (dein Haupt-Branch hat schon Regeln), mergst du ihn; sonst hat die Fabrik direkt auf den Haupt-Branch committet und das ist erledigt.'],
    'step-pages': ['GitHub Pages ist eingeschaltet (Source: GitHub Actions), damit deine App und das Dashboard eine Adresse bekommen.'],
    'github-token': ['Optional ergänzt du ein GitHub-Lese-Token als Repository-Secret `TEAMWAIN_DISPATCH_GITHUB_TOKEN`.'],
    'setup.startMode.item.person-start': ['Sende die erste Nachricht an ChatGPT'],
    'setup.startMode.item.github-automation': ['Lege auf GitHub eine Automatisierung für Copilot an'],
  },
});

/** The earlier wordings of the item with this catalog key in this language ([] = it never changed). */
export const oldWhats = (key, lang) => OLD_WHAT[lang]?.[key] ?? [];

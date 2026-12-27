---
paths: {{rulePaths.deployFirebase}}
---
# Nasazení funkcí (adaptér deploy-firebase)
- Cílený deploy jedné funkce stejně prochází discovery VŠECH exportů → bez `FUNCTIONS_DISCOVERY_TIMEOUT` spadne; výchozích 120 s nestačí pro těžký modulový graf (konfigurace: `adapterOptions.deploy-firebase.discoveryTimeout`, nyní {{firebase.discoveryTimeout}}). Měř profilem `require`, nehádej. Deploy nikdy nic nemaže: zrušená funkce zmizí jen `firebase functions:delete <fn> --region {{firebase.region}}`.
- `firebase functions:list` nezobrazuje datum nasazení → `gcloud functions describe <fn> --region {{firebase.region}} --project {{firebase.projectId}} --format="value(updateTime)"`; bez `--format` (a u `functions:list --json`) se vypíšou hodnoty env proměnných.
- `firebase functions:log --lines N` ignoruje N a nemusí vrátit nejnovější (vždy 15 záznamů) · logy čti `gcloud logging read '<filter>' --project {{firebase.projectId}} --freshness=30m --limit 2000` a filtr protitestuj na řetězci, který v logu JE.
- Nula volání v logu je důkaz mrtvosti jen když subsystém běžel: nejdřív přepínače a jejich datum, dotaz s `httpRequest.requestMethod!=""` a protitest filtru na funkci se známou nulou I známou aktivitou.
- Rozsah nasazení se měří těsně PŘED nasazením, ne při plánování: diff proti NASAZENÉMU stavu se sám nehlásí a `git status` je čistý.

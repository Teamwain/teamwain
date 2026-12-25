# Codemagic v Teamwain — checklist pro `codemagic.yaml`

Krátký návod pro projekt, který používá adaptér `build-codemagic` (`teamwain build start|status`).
Pozadí a ověření API: [rozhodnutí T5e](rozhodnuti/T5e-build-codemagic.md).

## 1. Spouštění: jen přes `teamwain build start`
- REST API **ignoruje triggery a větve z `codemagic.yaml`** — větev nebo tag se předává v `--ref`, workflow jménem v `--workflow` (id jsou v configu).
- Žádné ruční klikání v prohlížeči a žádný tag od agenta: build spouští `teamwain build start --ref <větev|refs/tags/x>`. Výjimka: vydání verze po schválení člověkem (`mobile.release`, [obchody.md](obchody.md)); tam build spouští značka verze a `triggering` musí znát jen značky (`events: - tag`), ne `push`.
- Workflow v `codemagic.yaml` nemusí mít zapnuté automatické spouštění; nespoléhej na ně.

## 2. Rychlost a limity
- Cache závislostí: `cache: cache_paths:` (pub / Gradle / CocoaPods / node_modules podle projektu). Bez cache doba buildu na Macu kolísá.
- Limit kroku (`timeout_in_minutes` kroku) nastav **s rezervou** nad nejhorší naměřenou dobou; dlouhé kroky nesmí mlčet — vypisuj průběh (např. `--verbose`, nebo `echo` po fázích).
- `max_build_duration` na úrovni workflow větší než součet kroků s rezervou. Překročení se v `teamwain build status` ukáže jako `failed (timeout)`.

## 3. Testovací krok: nula testů = chyba
Testovací nástroj může celou sadu odmítnout (např. lomítko v názvu testu) a skončit s kódem 0 bez jediného testu.
- Názvy testů bez znaků, které nástroj odmítá (`/`, `\`, `:`…) — ověř lokálně.
- Krok musí selhat, když proběhne 0 testů. Vzor (JUnit report):

```yaml
- name: Run tests
  script: |
    mkdir -p reports
    run_tests --report junit > reports/junit.xml   # your test runner
    COUNT=$(grep -o '<testcase' reports/junit.xml | wc -l)
    echo "tests executed: $COUNT"
    if [ "$COUNT" -eq 0 ]; then echo "ERROR: 0 tests executed"; exit 1; fi
```

## 4. Kde uvidím krok a důvod
`teamwain build status --id <id>` (text i `--json`) u `failed` / `canceled` ukáže krok, na kterém build skončil, a u překročení času důvod:

```
build status: failed (timeout) https://codemagic.io/...
  failed step: Build iOS (failed)
```

Pole `failedStep` a `reason` jsou v `--json` jen když je Codemagic vrátí. Tvar odpovědi `/actions` není v dokumentaci popsán (UNVERIFIED) — když chybí, výpis krok prostě neuvede.

# REVIEW.md — kontrolní seznam recenzenta

Recenzent čte tento soubor **z výchozí větve** (`git show origin/<výchozí>:REVIEW.md`), nikdy z PR, takže ho PR nemůže oslabit.
U každé položky, jejíž **Spouštěč** sedí na diff, napíše recenze jeden řádek `<ID> ✅` nebo `<ID> ⚠️ <důvod>`.
Režim (`recenzent.checklistMode` v datovém souboru pr-repair): `stin` (výchozí) = řádky jsou jen informace; `vynucovat` = ⚠️ je oprava k vrácení.
`Paths:` omezí položku na soubory (validátor zadání vypíše položky, které sedí na `touches` zadání); bez `Paths:` platí pro každou změnu.
Nová položka vzniká z opakované příčiny (návrh pravidla z retra může cílit na tento soubor): jeden incident, jeden spouštěč čitelný z diffu, jedna kontrola.

## R1 — Kopie bloku jinde
Spouštěč: diff přidá nebo změní blok (funkci, tabulku, seznam konstant, kus konfigurace), který má stejný text i jiný soubor.
Kontrola: druhá kopie je ve stejném PR změněná, nebo blok žije na jednom místě a zbytek ho importuje. Zapomenutá kopie se tiše rozejde.

## R2 — Testy, které importují změněný soubor
Spouštěč: diff změní nebo přejmenuje zdrojový soubor, exportované jméno nebo cestu.
Kontrola: každý test, který ho importuje, byl nalezen (hledej cestu i jméno), spuštěn a je zelený; žádný nebyl oslaben (`skip`, méně asercí, vyšší timeout).

## R3 — Generované soubory v PR
Paths: **/generated/**, **/dist/**, **/*.lock, package-lock.json, **/*.snap
Spouštěč: diff obsahuje generovaný soubor, lockfile nebo snapshot.
Kontrola: vznikl příkazem projektu (uvedeným v REPORTu), ne ruční úpravou, a změnil se i jeho zdroj; nesouvisející přegenerování je nález.

## R4 — REPORT je starší než poslední commit
Spouštěč: vždy (každé PR).
Kontrola: REPORT vznikl po posledním commitu hlavy a popisuje ten stav (testy běžely na konečném commitu). Starší REPORT o současné hlavě nic nedokazuje.

## R5 — IO v kořeni důvěry
Paths: .github/**, .claude/**, deploy/**, scripts/**, bin/**
Spouštěč: diff čte nebo zapisuje soubory, síť, proměnné prostředí či proces v kódu, který běží s důvěrou projektu (workflowy, hooky, skripty brány a vydání).
Kontrola: vstup pochází z výchozí větve nebo z připnuté verze, nikdy z PR; žádné tajemství se nedostane do logu; selhání končí uzavřeně (bez štítku, bez nasazení).

## R6 — Nový soubor bez volajícího
Spouštěč: diff přidá soubor (kód, workflow, šablonu, skript).
Kontrola: něco ho volá nebo načítá (volajícího jmenuj v `## Zapojení` PR), nebo nese `NOT-WIRED(#N): <důvod>` s issue, které ho zapojí. Nezapojený soubor je zátěž a skrývá, že funkce nefunguje.

## R7 — Stejná chyba jinde
Spouštěč: PR opravuje chybu, kterou nahlásil člověk nebo se našla v provozu.
Kontrola: REPORT říká, jak a kde se stejná příčina hledala a kolik míst se našlo; všechna jsou opravená, nebo mají vlastní issue; nový test bez opravy padá. V neprohledané appce najde stejnou chybu podruhé člověk.

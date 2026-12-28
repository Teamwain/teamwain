# Dispečer na serveru (@REPO@)

Tento adresář vyrenderoval `teamwain init` z `server.*` v `teamwain.config.json`. Obsahuje jednotky systemd a skripty, které na **jednom Linuxovém serveru**
spouštějí Dispečera Teamwain: každých 15 minut jeden tick (`@UNIT_PREFIX@-dispatch`), každou minutu jeden průchod příkazového kanálu bota
(`@UNIT_PREFIX@-dispatch-bot`), automatickou aktualizaci (`@UNIT_PREFIX@-dispatch-update`), měření týdenní spotřeby (`@UNIT_PREFIX@-dispatch-usage`)
a — jen ručně — démona podpisu Recenzenta B (`@UNIT_PREFIX@-recenzent-sign`). Dispečer nespotřebovává tokeny modelu; jen čte GitHub a volá Routines.

**Nic z toho se nespouští samo.** `install.sh` spouští člověk s `sudo`; `--dry-run` nic nemění.

## Co se vyrenderovalo a odkud jsou hodnoty

| klíč `server.*` | hodnota |
|---|---|
| `user` | uživatel Dispečera: `@USER@` |
| `signUser` | uživatel démona podpisu: `@SIGN_USER@` |
| `usageUser` | uživatel s přihlášeným CLI pro měření spotřeby: `@USAGE_USER@` |
| `prefix` | kam se instaluje snímek: `@PREFIX@` |
| `signPrefix` | pinnutá kopie démona: `@SIGN_PREFIX@` |
| `stateDir` | zapisovatelný stav běhu: `@STATE_DIR@` (v jednotkách připojen jako `@PREFIX@/@STATE_REL@`) |
| `configDir` | tajemství a režim Dispečera: `@CONFIG_DIR@` |
| `signConfigDir` | tajemství démona: `@SIGN_CONFIG_DIR@` |
| `unitPrefix` | předpona jednotek: `@UNIT_PREFIX@` |
| `timezone` (jinak `project.timezone`) | pásmo časovačů: `@TIMEZONE@` |
| `project.repo`, `project.defaultBranch` | `@REPO@`, `@BRANCH@` |

Další hodnoty: `usageHome` (domov uživatele měření), `forbiddenUser` a `runnerLabel` (ochrana v `install.sh`: Dispečer nesmí běžet pod uživatelem,
pod kterým běží kód z PR), `onFailureUnit` (volitelná jednotka, která se spustí při selhání; bez ní se řádek `OnFailure=` nevyrenderuje),
`packageDir` (kde v repu leží balíček Teamwain; `.` = kořen). Jiná hodnota = změň config a vyrenderuj znovu (`teamwain sync`). Při instalaci se dosazuje
jen `@NODE@` (cesta k `node`, volba `--node`, jinak `command -v node`, nejméně Node 22).

## Co musí platit v datech projektu

Dispečer čte cesty ze souborů `files.dispatch*` (viz schéma configu). Soubory stavu (`dispatchLedger`, `dispatchControl`, `dispatchSignState`, `dispatchVetoLog`)
musí ležet pod `@STATE_REL@/` — tam je připojen zapisovatelný `@STATE_DIR@`; zbytek `@PREFIX@` je pro službu jen ke čtení (`ProtectSystem=strict`).
Cesty v datech Dispečera (`paths`) mají být **absolutní** a mířit do `@CONFIG_DIR@` (režim `dispatch-mode`, token GitHubu `github-read-token`,
`routines/`) a do `@USAGE_DIR@/pct` (měření spotřeby). Identifikátory Routines, jejich tokeny a přihlašovací údaje kanálu notify jsou **jen v prostředí**:
`@CONFIG_DIR@/dispatch.env` (formát `NAZEV=hodnota`, vlastník root, skupina `@USER@`, režim 640); jména proměnných jsou v `adapterOptions` adaptérů.

## Instalace (jednou, ručně)

1. **Token čtení GitHubu.** Jemný PAT jen pro čtení tohoto repa (Contents, Pull requests, Issues, Actions: read) → soubor `@CONFIG_DIR@/github-read-token`,
   vlastník root, skupina `@USER@`, režim přesně `600` a vlastník = uživatel Dispečera (`install -m 600 -o @USER@ …`). Dispečer to ověřuje a jinak nic nespustí.
2. **Uživatel.** `useradd --system --create-home --shell /usr/sbin/nologin @USER@`. Nikdy uživatel, pod kterým běží runner (`@FORBIDDEN_USER@`, štítek `@RUNNER_LABEL@`) —
   `install.sh` to odmítne.
3. **Zdroj snímku.** Klon repa ve stavu `<SHA>` v adresáři vlastněném rootem (`git clone … /root/snapshot && git -C /root/snapshot checkout <SHA>`).
4. **Očekávané otisky:** `git -C /root/snapshot ls-tree -r <SHA> -- @SNAPSHOT_PATHS@ > /root/expected`.
5. **Dry-run:** `sudo /root/snapshot/deploy/server/dispatcher/install.sh --sha <SHA> --expected /root/expected --dry-run`.
6. **Ostře:** totéž bez `--dry-run`. Skript ověří git blob id každého souboru, zkopíruje snímek do `@PREFIX@`, založí režim `shadow` a nainstaluje jednotky.
   Časovač Dispečera se zapne jen s tokenem z kroku 1; časovač bota jen s `dispatch.env`; měření jen když existuje `@USAGE_USER@`.
7. **Kontrola:** `systemctl list-timers '@UNIT_PREFIX@-*'`, pak `systemctl start @UNIT_PREFIX@-dispatch.service` a `journalctl -u @UNIT_PREFIX@-dispatch`.
   Samotný `node @BIN@ dispatch selftest` (jako uživatel `@USER@`) ukáže síť a které klíče mají token a URL.

## Režim shadow a live

`@CONFIG_DIR@/dispatch-mode`: přesně `live` = Dispečer spouští Routines; cokoli jiného nebo chybějící soubor = `shadow` (jen zapisuje evidenci, nic nespouští).
Přepíná člověk: `echo live | sudo tee @CONFIG_DIR@/dispatch-mode`. `install.sh` soubor založí jako `shadow` jen tehdy, když neexistuje. Chyba čtení GitHubu = nic se
nespustí a tick skončí s kódem 1 (spustí se `onFailureUnit`, je-li nastavena).

## Hlídač tokenů a měření spotřeby

Měření (`@UNIT_PREFIX@-dispatch-usage`) každých 30 minut zapíše celé číslo 0–100 do `@USAGE_DIR@/pct`. Běží pod `@USAGE_USER@`, protože jen u něj je přihlášené CLI
(`@USAGE_HOME@/.claude`); Dispečer k přihlášení nesmí. Bez měření funguje ruční `/limit NN` z příkazového kanálu. Změna stupně hlídače = jedna zpráva kanálem notify.

## Automatická aktualizace

`@UNIT_PREFIX@-dispatch-update.timer` (root, každých 15 minut mimo tick) stáhne větev `@BRANCH@`, a pokud se změnily soubory snímku (`@SNAPSHOT_PATHS@`),
přeinstaluje Dispečera přes `install.sh` (nejdřív `--dry-run`, pak ostře; každý soubor se ověřuje proti blob id). Nepředek = STOP bez instalace. Zprávu o výsledku pošle
volitelný spustitelný soubor `@CONFIG_DIR@/dispatch-notify` (text je jeho jediný argument; přihlašovací údaje drží on sám). Vypnutí trvale:
`touch @CONFIG_DIR@/dispatch-update-off`, nebo `systemctl disable --now @UNIT_PREFIX@-dispatch-update.timer`. Aktualizace **nikdy** nesahá na démona podpisu ani na režimy.

## Démon podpisu Recenzenta B (jen ručně)

Odděluje klíč podpisu od Dispečera: klíč a tokeny má jen uživatel `@SIGN_USER@` (`@SIGN_CONFIG_DIR@`, 0400), Dispečer smí démona jen volat přes socket `@SIGN_SOCKET@`
(skupina `@USER@`). Kód démona leží v pinnuté kopii `@SIGN_PREFIX@/current`, kterou mění jen ruční instalace — nikdy `update.sh`, jinak by si sloučený kód podepsal sám.

a. Připrav `@SIGN_CONFIG_DIR@` (root:root 755).
b. Do něj ulož soubory `github-read-token`, `notify-token`, `notify-chat` (každý `@SIGN_USER@`, režim 0400, neprázdný) a případně `sign.env`; klíč podpisu buď
   `recenzent-b-signing.pem` tamtéž, nebo ponech starý v `@CONFIG_DIR@` (po úspěšném pingu se přesune).
c. `sudo install.sh --sign --sha <SHA> --expected /root/expected [--dry-run]`. Skript ověří uzávěru démona proti blob id, nainstaluje pinnutou kopii, socket a službu a pingne démona
   jako `@USER@`; teprve po odpovědi s veřejným klíčem smaže starý klíč.
d. Bez tajemství nebo při špatných právech skript skončí STOP se jménem souboru a nic neinstaluje. Démon bez klíče nebo se špatnými právy nepodepíše nic (fail closed).
e. Odinstalace démona: `systemctl disable --now @UNIT_PREFIX@-recenzent-sign.socket @UNIT_PREFIX@-recenzent-sign.service`, smaž jednotky a `@SIGN_PREFIX@`.

## Odinstalace

`sudo install.sh --uninstall` zastaví časovače, smaže jednotky `@UNIT_PREFIX@-dispatch*` a `@PREFIX@`. Stav `@STATE_DIR@` a tajemství v `@CONFIG_DIR@` zůstanou.

## Hardening (neměnit bez důvodu)

Všechny jednotky Dispečera mají `NoNewPrivileges=yes`, `PrivateTmp=yes`, `ProtectSystem=strict`, `ProtectKernelTunables=yes`, `ProtectControlGroups=yes`; démon navíc
`RestrictAddressFamilies`, `RestrictSUIDSGID`, `LockPersonality`, `UMask=0077` a běží pod vlastním uživatelem a socketem.

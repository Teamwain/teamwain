# Teamwain v0.8.0

## Pro uživatele
- **Schválený plán se opravdu začne stavět.** Projekt z průvodce, který staví Claude, se ve verzích 0.7 zastavil po schválení plánu a nepostavil nic. Kdo takový projekt má, potřebuje aktualizaci na 0.8.0.
- **Méně čekání:** Claude po odeslání plánu chvíli počká na vaši odpověď a pokračuje rovnou, ne až při dalším běhu za hodinu.
- **Rozestavěnou appku si otevřete jedním klepnutím i ze soukromého projektu** na bezplatném GitHubu. Uvidíte ji jen vy a lidé, které do projektu pustíte.
- **Jedna oprava nestojí hodinu čekání:** Claude změnu postaví, zkontroluje i opraví najednou.
- **Průvodce říká, jak na tom kroky jsou,** a ty, které čekají na vás, pustíte jedním tlačítkem.
- **Plán se v průvodci ukáže sám** a schválíte ho tam, bez dalšího přihlašování.
- **Po aktualizaci pracuje Claude opravdu s novou verzí.** Dřív mohl v prostředí používat dál tu starou. Kdo si upravil soubor `.claude/hooks/session-start.sh`, převezme si změnu sám; aktualizace na to upozorní.
- **Příběh jedné appky v číslech:** `teamwain story` řekne, jak dlouho trvala, kolikrát se práce vrátila a kolikrát musel zasáhnout člověk. Co neví, napíše jako „neznáme“.
- **Prověřené weby platí i pro Gemini,** a na vlastním serveru po zapnutí i pro Codex. Pro OpenCode seznam webů neplatí.
- **Uložené přihlášení k AI na serveru funguje už jen pro Codex.** U OpenCode, Gemini a Aideru ho uměl přečíst i příkaz, který AI spustí. Kdo ho používal, dostane větu, jak přejít na klíč.
- **Pojistka proti neschváleným doplňkům** pozná další způsoby, jak doplněk spustit, a běžné čtení souborů nechá být.
- **Zálohy nástěnky dělají, co slibujeme:** uchovávají se 90 dní a starší se mažou, poslední povedená zůstane vždy. Kdo už nástěnku má, spustí z nové verze `office setup --yes` a na firemní server zkopíruje nový `pull-backups.mjs`. Bez toho se u něj nic nezmění.
- **Průvodce po vypršeném přihlášení** nezapomene, kde jste skončili: řekne to a nabídne „Přihlásit se znovu“. Po odmítnutí se dá zkusit znovu a jazyk zvolený rychle po sobě už nepřeskočí zpátky.
- **Drobnosti z první skutečné instalace nástěnky** jsou opravené: srozumitelnější hlášky a méně slepých uliček.

## Připravujeme
- **Společná data pro kolegy:** appka nejdřív funguje s vlastními daty, potom ji průvodce připraví i pro ostatní. Klíče vkládáte jen vy, změny schvalujete vy.
- **Firemní nástěnka:** appky firmy na jednom místě, kdo za kterou odpovídá, žádost o přístup, záznam změn a které appky se opravdu používají (jen počty, žádná jména).
- **Firemní účet na GitHubu přímo v průvodci.**
- **Hlídání hotové appky:** když přestane odpovídat, založí se o tom úkol v projektu.
- **Tlačítko „Něco nejde?“ v průvodci,** které poradí na místě a připraví zprávu pro vaši AI.
- **Vydání nové verze jedním schválením z telefonu.**

## Živý test
- Přeskočen (--skip-live-test): Zkouška na skutečném projektu proběhla 28. 12. 2026 ručně: aktualizace z 0.7.2 a stavba přes Claude.

# __APP_NAME__

Malá nativní aplikace pro iPhone / iPad (Swift + SwiftUI). **Fáze 2 Teamwain:** poradce nejdřív doporučuje Expo; tento profil zvol, jen když potřebuješ něco nativního a máš Mac.

- `Sources/StarterCore/` — logika (bez importu SwiftUI); obyčejné jednotkové testy v `Tests/`
- `App/` — co vidíš (SwiftUI) a texty `Localizable.xcstrings` (en + cs + de)
- `node scripts/check-starter.mjs` — kontrola projektu bez Macu (logika bez UI, texty v en + cs + de, v repu žádný podpisový materiál)

## Poctivá omezení

- Cloudová session nemá macOS: Swift nepřeloží ani nespustí. Kód ověří až CI job `ios` (macOS) nebo Xcode na tvém Macu.
- V repu není žádné podepisování, certifikát ani tajemství a Teamwain je nikdy nepřidá. Podpis je krok člověka v Xcode / Xcode Cloud.

## 1. Otestuj logiku (CI, bez Apple účtu)

GitHub → **Actions** → **App · Build** → **Run workflow** (nebo pošli tag `v0.1.0`). Job `ios` pustí na macOS runneru `swift test` a po kroku 2 projekt Xcode i přeloží a otestuje na simulátoru **bez podepisování**.

Cena: veřejné repo je zdarma. U **soukromého** repa se platí asi 0,062 USD za minutu macOS (15 minut ≈ 0,93 USD), proto job neběží při pushi, jen ručně nebo na tag. U soukromého repa raději použij Xcode Cloud (níže).

## 2. Založ projekt Xcode (jednou, na Macu)

1. Xcode → **File → New → Project → iOS → App**, název jako složka, rozhraní **SwiftUI**, ulož do této složky (`.xcodeproj` vedle `Package.swift`).
2. Smaž vygenerované `ContentView.swift` / `*App.swift`, soubory z `App/` přetáhni do targetu (copy: vypnuto).
3. **File → Add Package Dependencies → Add Local…** → tato složka → přidej `StarterCore` do targetu aplikace.
4. Spusť v simulátoru (⌘R). `.xcodeproj` commitni; tým (team) do souboru projektu ručně **nepiš** (kontrola to odmítne).

## 3. Xcode Cloud (doporučeno pro soukromé repo)

Potřebuje Apple Developer Program (99 USD / rok); v ceně je 25 compute hodin / měsíc (kopie podmínek je v docs/rozhodnuti/2026-12-14-poradce-a-profily.md, 12. 12. 2026).

1. Xcode → **Product → Xcode Cloud → Create Workflow**; povol přístup k repu na GitHubu.
2. Spouštěč: **Tag** `v*` (ne každý push). Akce: **Test**, případně **Archive** kvůli TestFlightu.
3. Certifikáty a profily spravuje sám Xcode Cloud; do repa ani do GitHub secrets nejde nic.
4. TestFlight, texty v App Store Connect, screenshoty a odeslání do review zůstávají ruční kroky.

## Změň před první instalací

Bundle identifier (Xcode → target → Signing & Capabilities) je identita aplikace. Nastav ho jednou, než ji někdo nainstaluje: nové id je nová aplikace.

# __APP_NAME__

Eine kleine native Android-App (Kotlin + Jetpack Compose). Sie wird in der Cloud gebaut: jeder Build erzeugt eine installierbare APK.

- `app/src/main/kotlin/app/starter/core/` — die Logik (kein Android-Import); sie hat einfache Unit-Tests in `app/src/test`
- `app/src/main/kotlin/app/starter/ui/` — was du siehst (Compose)
- `node scripts/check-starter.mjs` — prüft das Projekt ohne Android-Werkzeuge (Logik ohne Android, Texte in en + cs + de, festgelegtes Gradle, kein Schlüssel im Repo)

## APK aufs Handy (ohne Store, kostenlos)

1. GitHub → **Actions** → **App · Build** → **Run workflow** (oder einen Tag `v0.1.0` pushen).
2. Den fertigen Lauf öffnen → **Artifacts** → `apk-debug` → herunterladen und entpacken.
3. `app-debug.apk` aufs Handy schicken und öffnen. Android fragt einmal, ob die Installation aus dieser Quelle erlaubt ist.

Die Debug-APK ist mit einem Debug-Schlüssel signiert: für dich und die Familie genug, nicht für einen Store.

## Eingeschränkte Verteilung (kostenlos, bis zu 20 Geräte)

Die Android Developer Console bietet „limited distribution“ für ein persönliches Konto kostenlos an (bis zu 20 Geräte; die aktuellen Bedingungen stehen in der Hilfe der Android Developer Console, die Kopie in docs/rozhodnuti/2026-12-14-poradce-a-profily.md stammt vom 28. 11. 2026). Dafür braucht es einen Release-Build, der mit DEINEM Schlüssel signiert ist, also ein manueller Schritt:

1. Den Signaturschlüssel auf deinem Computer erzeugen (`keytool -genkey -v -keystore release.jks -alias release -keyalg RSA -keysize 2048 -validity 10000`) und AUSSERHALB des Repos halten (`*.jks` wird ignoriert).
2. Schlüssel und Passwörter nur in eine GitHub-**Environment** mit Freigebenden legen (nie ein einfaches Repo-Secret, nie eine Datei).
3. Die Fabrik um einen Release-Job bitten, der den Schlüssel aus dieser Environment liest. Der Starter hat absichtlich keinen: ein signierender Build braucht die Freigabe eines Menschen.
4. Google Play selbst kostet einmalig 25 USD; ein neues persönliches Konto muss vor der Produktion einen geschlossenen Test durchlaufen.

## Vor der ersten Installation ändern

`applicationId` in `app/build.gradle.kts` (jetzt `app.starter`) ist die Identität der App. Einmal ändern, bevor sie jemand installiert: eine neue ID ist eine neue App.

## Build auf dem eigenen Computer (optional)

Android Studio öffnet das Projekt so, wie es ist. In der Shell: `./gradlew assembleDebug test` (braucht JDK 17 und das Android SDK; die SDK-Lizenzen akzeptierst du selbst).

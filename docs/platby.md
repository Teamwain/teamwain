# Platby v appce / Payments in the app / Zahlungen in der App (T18b, #369)

Starter appky (web i Expo) umí tlačítko **Zaplatit** bez serveru a bez tajného klíče. / The starter apps (web and Expo) have a **Pay** button without a server and without a secret key. / Die Starter-Apps (Web und Expo) haben einen **Bezahlen**-Knopf ohne Server und ohne geheimen Schlüssel.

Zdroj / Source / Quelle (ověřeno / checked / geprüft 2026-12-14): [Payment Links](https://docs.stripe.com/payment-links), [After a payment link payment](https://docs.stripe.com/payment-links/post-payment).

## English

1. **Stripe account.** Create one at stripe.com. Stay in **test mode** (sandbox) until everything works.
2. **Create a Payment Link** in the Stripe dashboard (Payment Links → New): pick the product and the price. Under **After the payment** choose *Don't show confirmation page* and redirect to your app with `?paid=1`, for example `https://<owner>.github.io/<repo>/?paid=1`.
3. **Paste the link** (`https://buy.stripe.com/…`) into `PAYMENT_LINK` in `src/ui/config.ts`. Empty = no button.
4. Try it with a test card from Stripe's docs, then repeat the steps in live mode and replace the link.

The app holds **only the public link**. Never put a Stripe secret key (`sk_…`, `rk_…`) or a webhook secret (`whsec_…`) into the app or the repository; the secret scan of the factory reports them. A link on any other address than `buy.stripe.com` / `checkout.stripe.com` is not shown (the button stays hidden). In the Expo app on a phone the redirect needs the app's own link scheme; the web export (preview) works as described. Subscriptions tied to a sign-in come later, on top of the backend (T14g6).

Taxes and invoices are the responsibility of the operator of the app.

## Česky

1. **Účet Stripe.** Založ ho na stripe.com. Dokud všechno nefunguje, zůstaň v **testovacím režimu** (sandbox).
2. **Vytvoř Payment Link** v dashboardu Stripe (Payment Links → New): vyber produkt a cenu. V části **After the payment** zvol přesměrování do appky s `?paid=1`, např. `https://<owner>.github.io/<repo>/?paid=1`.
3. **Vlož odkaz** (`https://buy.stripe.com/…`) do `PAYMENT_LINK` v `src/ui/config.ts`. Prázdné = tlačítko se nezobrazí.
4. Vyzkoušej testovací kartou z dokumentace Stripe, pak totéž v ostrém režimu a odkaz vyměň.

Appka drží **jen veřejný odkaz**. Nikdy nedávej tajný klíč Stripe (`sk_…`, `rk_…`) ani webhook secret (`whsec_…`) do appky nebo repa; sken tajemství Teamwain je nahlásí. Odkaz na jinou adresu než `buy.stripe.com` / `checkout.stripe.com` se nezobrazí (tlačítko zůstane skryté). V Expo appce v telefonu potřebuje přesměrování vlastní schéma odkazů appky; webový export (náhled) funguje, jak je popsáno. Předplatné vázané na přihlášení přijde později nad backendem (T14g6).

Daně a faktury jsou odpovědností provozovatele appky.

## Deutsch

1. **Stripe-Konto.** Lege es auf stripe.com an. Bleibe im **Testmodus** (Sandbox), bis alles funktioniert.
2. **Payment Link erstellen** im Stripe-Dashboard (Payment Links → New): Produkt und Preis wählen. Unter **After the payment** auf deine App mit `?paid=1` weiterleiten, z. B. `https://<owner>.github.io/<repo>/?paid=1`.
3. **Link einfügen** (`https://buy.stripe.com/…`) in `PAYMENT_LINK` in `src/ui/config.ts`. Leer = kein Knopf.
4. Mit einer Testkarte aus der Stripe-Dokumentation ausprobieren, dann dasselbe im Live-Modus und den Link ersetzen.

Die App enthält **nur den öffentlichen Link**. Lege nie einen geheimen Stripe-Schlüssel (`sk_…`, `rk_…`) oder ein Webhook-Secret (`whsec_…`) in der App oder im Repository ab; der Geheimnis-Scan der Fabrik meldet sie. Ein Link zu einer anderen Adresse als `buy.stripe.com` / `checkout.stripe.com` wird nicht angezeigt (der Knopf bleibt versteckt). In der Expo-App auf dem Handy braucht die Weiterleitung das eigene Link-Schema der App; der Web-Export (Vorschau) funktioniert wie beschrieben. Abos mit Anmeldung folgen später auf dem Backend (T14g6).

Steuern und Rechnungen liegen in der Verantwortung des Betreibers der App.

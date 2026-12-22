# Personen in der Firma

Die Liste der Personen und der Apps, die sie öffnen dürfen. Alles läuft im Cloudflare der Firma, sonst sieht es niemand. Zwei Teile über einer Datenbank:

| Teil | Wer ihn öffnen darf | Was er kann |
|---|---|---|
| `people-gate` (`wrangler.gate.toml`) | öffentlich | sagt nur dem Tor von Cloudflare, ob eine Person hinein darf. Eine Frage ohne Signatur von Cloudflare lehnt er ab. |
| `people-admin` (`wrangler.admin.toml`) | nur Administratoren | hinzufügen, entfernen, für eine App zulassen, Verlauf der Änderungen |

## Einrichtung (einmal)

Bevor du beginnst: schalte in Zero Trust → **Integrations → Identity providers → Add new identity provider** die **One-time PIN** ein. Ohne sie bekommt niemand einen Code.

1. Lege in Cloudflare die D1-Datenbank `people` an und wähle die **EU**. Das ist nicht vorausgewählt und später nicht änderbar. Trage ihre Nummer in beide Dateien `wrangler.*.toml` ein (`database_id`).
2. Trage in beide Dateien `TEAM_DOMAIN` ein (`firma.cloudflareaccess.com`).
3. Lege die Tabellen an und veröffentliche das Tor: `npx wrangler d1 migrations apply people --remote -c wrangler.gate.toml`, dann `npx wrangler deploy -c wrangler.gate.toml`.
4. Stelle das Tor `people-gate` auf **öffentlich**. Es ist der einzige öffentliche Teil. Seinen Signaturschlüssel erzeugt es selbst und speichert ihn in der Datenbank; niemand gibt ihn ein.
5. Lege in Zero Trust die Regel „Personen“ vom Typ **External Evaluation** an: Evaluate URL = Adresse des Tors + `/evaluate`, Keys URL = Adresse des Tors + `/keys`. Füge keine E-Mails hinzu.
6. Trage in `wrangler.admin.toml` `FIRST_ADMIN_EMAIL` ein (der erste Administrator) und veröffentliche: `npx wrangler deploy -c wrangler.admin.toml`. Erlaube die App `people-admin` **nur Mitgliedern des Cloudflare-Kontos**, Umfang **All traffic**. Trage danach ihre Nummer in `ADMIN_AUD` ein und veröffentliche erneut.
7. Öffne `people-admin` und füge sofort einen zweiten Administrator hinzu. Auch er muss Mitglied des Cloudflare-Kontos sein, sonst kommt er nicht hinein. Entferne dich selbst erst, wenn seine Anmeldung geklappt hat.

## Jeden Tag

- **Hinzufügen:** E-Mail → „Hinzufügen“ → „Zulassen für“ die App. Schick der Person den Link zur App und dazu: „Melde dich genau mit dieser E-Mail an. Kein Code angekommen? Bitte den Administrator, dich hinzuzufügen.“ Wer nicht auf der Liste steht, bekommt keinen Code, auch wenn die Seite das behauptet.
- **Entfernen:** „Entfernen“. Die Apps lassen die Person beim nächsten Laden nicht mehr hinein, auch wenn sie noch angemeldet ist. Entferne sie auch aus GitHub und dem Cloudflare-Konto, falls sie dort ist.
- Der letzte Administrator kann nicht entfernt werden.

## Wenn etwas nicht geht

- **Die Liste antwortet nicht:** die Apps bleiben gesperrt. Ein Administrator kommt als Mitglied des Cloudflare-Kontos in `people-admin`, das Tor braucht er dafür nicht.
- **Was die Sperre nicht garantiert:** ein Administrator des Cloudflare-Kontos kann die Sperren ausschalten oder die Datenbank direkt ändern. Halte ihre Zahl klein und verlange die Bestätigung in zwei Schritten.
- Auch der Signaturschlüssel liegt in der Datenbank. Schick ihre Sicherung niemandem und lege sie nicht ins Repository.
- Die Firma sollte den **bezahlten Workers-Tarif** haben. Das Tor ist öffentlich: im kostenlosen Tarif kann ein Fremder es überfluten, das Tageslimit verbrauchen und die Apps bleiben gesperrt.

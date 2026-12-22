# Lidé ve firmě

Seznam lidí a appek, do kterých smějí. Běží celý v Cloudflare firmy, nikdo jiný ho nevidí. Dvě části nad jednou databází:

| Část | Kdo na ni smí | Co umí |
|---|---|---|
| `people-gate` (`wrangler.gate.toml`) | veřejná | jen odpoví bráně Cloudflare, zda člověka pustit. Dotaz bez podpisu Cloudflare odmítne. |
| `people-admin` (`wrangler.admin.toml`) | jen správci | přidat, odebrat, pustit do appky, historie změn |

## Nastavení (jednou)

Než začneš: v Zero Trust → **Integrations → Identity providers → Add new identity provider** zapni **One-time PIN**. Bez něj nikomu nepřijde kód.

1. V Cloudflare založ databázi D1 `people` a zvol **EU**. Není to předvolené a později to změnit nejde. Její číslo vyplň v obou souborech `wrangler.*.toml` (`database_id`).
2. V obou souborech vyplň `TEAM_DOMAIN` (`firma.cloudflareaccess.com`).
3. Vytvoř tabulky a nasaď bránu: `npx wrangler d1 migrations apply people --remote -c wrangler.gate.toml`, pak `npx wrangler deploy -c wrangler.gate.toml`.
4. Bránu `people-gate` nastav jako **veřejnou**. Je to jediná veřejná část. Podpisový klíč si vytvoří sama a uloží ho do databáze; nikdo ho nevkládá.
5. V Zero Trust založ pravidlo „Lidé“ typu **External Evaluation**: Evaluate URL = adresa brány + `/evaluate`, Keys URL = adresa brány + `/keys`. Nepřidávej do něj e-maily.
6. V `wrangler.admin.toml` vyplň `FIRST_ADMIN_EMAIL` (první správce) a nasaď: `npx wrangler deploy -c wrangler.admin.toml`. Appce `people-admin` nastav přístup **jen pro členy účtu Cloudflare**, rozsah **All traffic**. Pak vyplň její číslo do `ADMIN_AUD` a nasaď znovu.
7. Otevři `people-admin` a hned přidej druhého správce. I on musí být členem účtu Cloudflare, jinak se do správy nedostane. Sám se odeber, až když se mu přihlášení povede.

## Každý den

- **Přidat:** e-mail → „Přidat“ → „Pustit do“ appky. Pošli člověku odkaz na appku a větu: „Přihlas se přesně tímto e-mailem. Nepřišel kód? Požádej správce o přidání.“ Kdo není na seznamu, kód nedostane, i když stránka tvrdí, že odešel.
- **Odebrat:** „Odebrat“. Appky ho při dalším načtení nepustí, i když je ještě přihlášený. Odeber ho také z GitHubu a z účtu Cloudflare, pokud tam je.
- Posledního správce odebrat nejde.

## Když něco nejde

- **Seznam neodpovídá:** appky zůstanou zamčené. Správce se do `people-admin` dostane jako člen účtu Cloudflare, brána k tomu není potřeba.
- **Co zámek nezaručí:** správce účtu Cloudflare může zámky vypnout nebo změnit databázi přímo. Proto ať je jich málo a mají dvoufázové ověření.
- V databázi je i podpisový klíč. Její zálohu nikomu neposílej a nedávej ji do repozitáře.
- Firma má mít **placený tarif Workers**. Brána je veřejná: na bezplatném tarifu ji cizí člověk zahltí dotazy, vyčerpá denní limit a appky zůstanou zamčené.

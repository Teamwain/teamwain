// core/intake/better-bought.mjs — "this is better bought" (T163, #1364): three things a ready-made program does better than an app built here, and what we gladly build instead.
// The only place with these texts. The role Zadavatel reads this file (templates/<lang>/routines/zadavatel.md, STEP 3) and says `why` and `instead` once, word for word.
// Advice, never a condition: after "yes, build it" the app is built as the person wrote it. Pay stays a sensitive topic in sensitive.mjs.
// No name of a program, no price, no number of a law: they get old and nobody here can check them (the test refuses digits and links).
// `why` and `instead` together fit into one question of a plan (LIMITS.question in core/connections/format.mjs).

/**
 * `words` are written like the ones of SENSITIVE_TOPICS (the comment there explains `*` and `~`), and the test tries them with the search of sensitive.mjs itself.
 * They are only a help, the meaning of the idea decides. Rather miss one than bother people: "an overview of paid invoices" issues none, "a logbook of trips" is no accounting.
 */
export const BETTER_BOUGHT = Object.freeze({
  accounting: {
    words: [
      // not "podklady pro ucetnictvi": that is what we gladly build
      '(?<! (?:podklady|podkladu|doklady|dokladu) pro )ucetnictvi', 'ucetni* zaverk*', 'ucetni* uzaverk*', 'danov* priznani', 'priznani k dani', 'priznani k dph', 'danov* evidenc*',
      'bookkeeping', '(?<! (?:documents|receipts|papers) for )accounting(?! for )', 'tax return*', 'vat return*',
      '(?<! (?:unterlagen|belege) fur die )buchhaltung', 'finanzbuchhaltung', 'buchfuhrung', 'buchfuehrung', 'steuererklarung*', 'steuererklaerung*', 'umsatzsteuervoranmeldung*',
    ],
    why: {
      cs: 'Na účetnictví a daňová přiznání je lepší hotový program: pravidla se mění a chyba stojí peníze.',
      en: 'For accounting and tax returns a ready-made program is better: the rules change and a mistake costs money.',
      de: 'Für Buchhaltung und Steuererklärungen ist ein fertiges Programm besser: Die Regeln ändern sich und ein Fehler kostet Geld.',
    },
    instead: {
      cs: 'Rádi místo toho postavíme přehled podkladů, které předáte účetní.',
      en: 'We will gladly build an overview of the documents for your accountant instead.',
      de: 'Gern bauen wir stattdessen eine Übersicht der Unterlagen für Ihre Steuerberatung.',
    },
  },
  invoicing: {
    words: [
      // no `vystaven*`: an overview of issued invoices issues none
      '(?:vystavovani|vystavovat|vystavit|vystaveni) ~ faktur*', '(?:vytvareni|tvorba|tvorbu|generovani|psani) faktur', '(?:vytvaret|generovat|psat) faktury', 'fakturace', 'fakturaci', 'fakturovani', 'fakturovat',
      'invoicing', '(?:issue|issuing|create|creating|write|writing|generate|generating) (?:(?:an|my|our|new|customer) )?invoice*', 'invoice generator*',
      'rechnung* (?:an ~ kunden )?(?:schreiben|erstellen|ausstellen)', 'rechnungsstellung', 'rechnungserstellung', 'rechnungsprogramm*', 'fakturierung',
    ],
    why: {
      cs: 'Na vystavování faktur zákazníkům je lepší hotový program: pravidla se mění a chyba stojí peníze.',
      en: 'For issuing invoices to customers a ready-made program is better: the rules change and a mistake costs money.',
      de: 'Für das Ausstellen von Rechnungen an Kunden ist ein fertiges Programm besser: Die Regeln ändern sich und ein Fehler kostet Geld.',
    },
    instead: {
      cs: 'Rádi místo toho postavíme kontrolu došlých faktur: co přišlo, co je zaplacené a co ještě ne.',
      en: 'We will gladly build a check of received invoices instead: what came, what is paid and what is not yet.',
      de: 'Gern bauen wir stattdessen eine Kontrolle der Eingangsrechnungen: was kam, was bezahlt ist und was noch nicht.',
    },
  },
  mailing: {
    words: [
      // "e-mail" is read as two words; not `post*`: "hromadny postup"
      'hromadn* (?:rozesilani|rozesilat|rozeslani|rozeslat|posta|posty|postu|e mail*|email*|mail*)', '(?:rozesilani|rozesilat|rozeslat) ~ newsletter*', 'rozesilani (?:posty|e mailu|emailu|mailu)',
      '(?:bulk|mass) (?:e mail*|email*|mail*)', '(?:e mail|email|mailing) campaign*', '(?:send|sending) (?:(?:a|my|our|the) )?newsletter*',
      'massenmail*', 'massen e mail*', 'massenversand', 'serienmail*', 'serien e mail*', 'rundmail*', 'newsletter* (?:an ~ kunden )?(?:versenden|verschicken)', 'newsletterversand',
    ],
    why: {
      cs: 'Na hromadné rozesílání pošty je lepší hotová služba: zprávy z vlastní appky často skončí ve spamu.',
      en: 'For bulk e-mail a ready-made service is better: messages from an app of your own often end up in spam.',
      de: 'Für Massen-E-Mails ist ein fertiger Dienst besser: Nachrichten aus einer eigenen App landen oft im Spam.',
    },
    instead: {
      cs: 'Rádi místo toho postavíme seznam lidí a přípravu textu, který pak rozešle ta služba.',
      en: 'We will gladly build the list of people and the preparation of the text instead, and the service sends it.',
      de: 'Gern bauen wir stattdessen die Liste der Personen und die Vorbereitung des Textes, den dann der Dienst versendet.',
    },
  },
});

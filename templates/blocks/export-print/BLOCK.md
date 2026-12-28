---
id: export-print
version: 2
profiles: web-pwa, web-auth
when: People need the data on paper, as a PDF or in Excel.
asks.cs: Co potřebujete dostat ven: vytištěný list (nebo PDF), tabulku do Excelu, nebo obojí?
asks.en: What do you need to get out: a printed page (or PDF), a table for Excel, or both?
asks.de: Was brauchen Sie: einen Ausdruck (oder PDF), eine Tabelle für Excel oder beides?
---
# Print, save as PDF, export to CSV

## Steps
1. Print and PDF go through the browser: a button calls `window.print()`, the person picks a printer or "Save as PDF". No PDF library.
2. Add `@media print`: hide navigation and buttons, black on white, `@page { size: A4; margin: 15mm; }`,
   `tr, .card { break-inside: avoid; }`, `thead { display: table-header-group; }` so headings repeat.
3. Print everything the person means, not only what is scrolled into view or on the current page of a paged list.
4. CSV: UTF-8 starting with the BOM `\uFEFF` (without it Excel garbles accented letters), lines end with CRLF.
5. Separator by the person's locale: `;` where the decimal mark is a comma (cs, de), `,` otherwise. Write numbers with the same locale's decimal mark.
6. Quote a field that holds the separator, a quote or a line break; double the quotes inside.
7. A text starting with `=`, `+`, `-`, `@`, a tab or CR gets a leading `'`, so Excel does not run it as a formula. Real numbers stay numbers.
8. Download through a `Blob` and `<a download>`; name the file after the content and the date.

## Common mistakes
- A `sep=;` first line: Excel then ignores the BOM and accented letters break.
- Splitting or joining CSV without quoting.
- Codes with leading zeros or long numbers: Excel changes them when it opens a CSV. Say so, or prefix them as text.
- Colours and backgrounds that vanish in print and take the meaning with them.

## Test
- The CSV text starts with the BOM, keeps accented letters, and survives a field with the separator, a quote and a new line.
- A value like `=1+1` comes out neutralised; a negative number stays a number.
- Print preview of a long list: several pages, repeated headings, no cut rows. Try it on a phone too: some in-app browsers ignore `window.print()`.

## Never
- Send the data to an online converter or PDF service.
- Export fields the person cannot see in the app.

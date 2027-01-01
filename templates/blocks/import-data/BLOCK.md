---
id: import-data
version: 1
profiles: web-pwa
when: People already keep the data in Excel, a CSV file or another table and want it in the app.
asks.cs: Chcete do appky dostat i to, co už v tabulce máte, nebo začít s prázdnou?
asks.en: Do you want what is already in your table brought into the app, or do you want to start empty?
asks.de: Sollen die Daten aus Ihrer Tabelle in die App übernommen werden, oder möchten Sie leer anfangen?
---
# Bring data in from Excel or CSV

Everything happens in the browser: the file is read on the person's device and is not sent anywhere. No server and no library is needed.

## Steps
1. **Add or replace?** Ask this first, nothing preselected. "Replace" says how many records it will remove, with their items
   and photos, and offers a backup (step 10). The removed ones are kept aside for undo (step 9), not deleted.
2. **Choose a file:** `<input type="file" accept=".xlsx,.xlsm,.csv">`. Limits for size and rows are named constants with a plain message.
   An old `.xls` or a file with a password: ask the person to save it as `.xlsx` without a password.
3. **Read CSV:** decode with `new TextDecoder('utf-8', { fatal: true })`; if that throws, use `windows-1250` (cs) or `windows-1252` (en, de).
   Drop the BOM. Find the separator (`;`, `,` or tab) outside quotes. A quoted field may hold the separator, `""` and line breaks.
4. **Read Excel:** `.xlsx` is a ZIP of XML parts: unpack with `DecompressionStream('deflate-raw')` and a cap on the unpacked size, parse with
   `DOMParser`. Let the person pick the sheet. A cell with `t="s"` points into `sharedStrings.xml`; with `t="inlineStr"` the text is in `<is>`, not
   in `<v>`. Empty cells are missing from the file: take the column from `r` (`C5`), never from the order. A date is a number whose style has a
   date format; count its days from 30 Dec 1899, or from 1 Jan 1904 only when `date1904` is `1` or `true` (the attribute may be there with `0`).
   `<v>` of a formula cell is the result Excel saved.
5. **Match columns:** show each column with a few of its values next to a field of the app and suggest a match by name. "Do not import" is a choice.
   Let the person confirm the header row and choose the decimal mark and the order of day and month when the values allow both readings.
6. **Preview:** the first rows as the app will store them, and a list of **every** bad row: its row number in the file, the column, the value and why.
   Leave out blank rows and the totals row, and say how many. Rows hidden by a filter in Excel are imported too; say so.
7. **Recognise repeats:** compare by a column the person names as unique (code, number). Without one, compare the whole original row and count
   equal rows: two equal rows in one file are two records, the same file a second time adds none. Store this mark with the record, so an edit
   in the app does not hide the match. Same code but other values: show both and ask "keep" or "update".
   If the app has a trash, compare with the records in it too. A match there is never added again: say "This one is in the trash" and ask
   "bring back" or "leave in the trash"; left there, it counts as skipped with that reason.
8. **Confirm and write:** validate everything first, then write all records and the note about this import (id, time, file name, counts) in
   **one** IndexedDB transaction; an app that keeps one `localStorage` value writes it once. Closed halfway = nothing was imported.
   Result: "Imported 120, skipped 3", with the skipped rows and the reasons still open to read. Imported + skipped = data rows in the file.
9. **Undo the whole import:** keep it available after a reload. It removes what the import added, also from the trash, and brings back what it
   updated, replaced or returned from the trash. So keep the old state in the same transaction: replaced records whole, with their ids, items and
   photos. They do not go to the trash and are not in lists, totals, search, export or step 7. Remove them for good only when undo ends: the
   person confirms "Keep this import", or starts the next one after being told. Records changed or deleted by hand since then: list them and
   ask first. Records added by hand stay.
10. **Backup:** one button downloads all data of the app as a versioned JSON file: records, items, the trash, what step 9 keeps, and the
    photos and other files. `JSON.stringify` turns a `Blob` into `{}`, so store each as base64 with its type and make it a `Blob` again on restore.
    Restore **replaces** all data, never adds to it, and keeps ids and links. Check the whole file and convert the photos first, say what will be
    replaced and ask, then write in one transaction.
11. **Compare totals:** for number columns show "Total in Excel 48 200, in the app 48 200". Take the Excel side from the saved result of the totals
    cell (`<v>`), never from your own sum. Compare only the rows of this file, rounded to the shown decimals. If they differ, say by how much
    and which skipped rows explain it. No saved result in the file: say "The file holds no total to compare with", not "It matches".

## Common mistakes
- Code `007` turned into 7. Codes, phone numbers and postcodes are text. In Excel such a cell may hold 7 with the format `000`: use the format.
- `Number('1 234,50')` or `parseFloat('12,5')`: remove spaces, also the non-breaking ones, and read the mark chosen in step 5.
  Numbers inside the XML of `.xlsx` always use a dot, whatever the language of Excel.
- `new Date('3.4.2026')`: read the parts yourself. Keep a plain date as `YYYY-MM-DD`; UTC conversion moves it by a day.
- An empty cell stored as 0, or a value that cannot be read stored as empty.
- Waiting for the file inside the transaction: IndexedDB closes it. Read and check first, write last.
- Showing values through `innerHTML`: a cell may hold HTML. Use `textContent` or the normal output of the framework.

## Test
- Code `007` stays `007`, from CSV and from an Excel cell with the format `000`.
- Decimal comma: `12,5` and `1 234,50` give 12.5 and 1234.5. Czech and German letters from UTF-8 and from the older Windows encoding.
- A date is the same day in several time zones; a blank row is no record; a bad row is in the list and in the "skipped" count.
- The same file twice: the second time adds 0. Two equal rows in one file: two records.
- A write that fails halfway leaves the data exactly as before. Undo after "add", after "update" and after "replace" does the same.
- Totals: equal, different because of a skipped row, and a file without a saved result.
- "Replace" over a record with a photo and items, reload, undo: the record, its items and the photo are back, with the same ids.
- With a trash: import, delete one row, import the same file again: it adds 0 and says the row is in the trash. Bring it back: one record, not two.
- Excel: `date1904="0"` does not move dates, `date1904="1"` does; an `inlineStr` cell has its text; a missing cell does not shift the next ones.
- Backup, clear, restore with a record that has a photo and items: everything equals the original, the photo opens and ids are the same.
- By hand: a real file of the person, on a phone too.

## Never
- Send the file or its content anywhere, not to an online converter and not to an AI.
- Run macros or formulas from the file.
- Skip, shorten or guess a value silently.
- Replace data without a clear question and a way back.

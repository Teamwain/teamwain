---
id: trash
version: 1
profiles: web-pwa
when: Something can be deleted in the app and losing it by mistake would hurt.
asks.cs: Bez otázky, jen to člověku oznam. Smazané věci zůstanou 30 dní v koši a půjdou vrátit.
asks.en: No question, just tell the person. Deleted things stay in the trash for 30 days and can be brought back.
asks.de: Keine Frage, nur mitteilen. Gelöschtes bleibt 30 Tage im Papierkorb und lässt sich zurückholen.
---
# Trash for 30 days

## Steps
1. Deleting sets `deletedAt` (a moment, `Date.now()`) on the record instead of removing it. A record without the field is not deleted, so
   data from before this change needs no conversion.
2. **One** function returns the records that are not deleted. Lists, totals, counts, search, filters, choices in forms, reminders, print and
   export all read through it. Only the trash screen, the full backup and an import recognising repeats read everything. The import must see
   a match in the trash and tell the person, otherwise it adds a second copy (block `import-data`, step 7).
3. What belongs to the record goes with it: items, notes, photos. Mark them in the same write with the same `deletedWith` id. Bringing the
   record back returns exactly those; an item deleted on its own earlier stays in the trash.
4. Right after deleting, show a short notice "Deleted" with "Bring back". It must be reachable by keyboard and must not be the only way back.
5. The screen "Trash": name, when it was deleted, "12 days left", and the buttons "Bring back" and "Delete now". Newest first.
   Say on top that things disappear after 30 days, and show a sentence when the trash is empty.
6. `TRASH_DAYS = 30` is one named constant. Age = `(now - deletedAt) / 86 400 000`. Days left = `TRASH_DAYS` minus the whole days of the age.
   A record is removed for good when its age reaches `TRASH_DAYS`: on day 29 it is there with "1 day left", on day 31 it is gone.
7. Clean up when the app opens and when the person returns to it, before the trash is shown. Without a server nothing runs while the app is
   closed, so an old record goes at the next opening. Check the age again inside the write: another tab may have brought it back.
8. "Delete now" asks once, names the thing and says it cannot be undone. Final removal, here and in the clean-up, takes **everything** that belongs
   to the record: the items and photos from step 3 and also items deleted on their own earlier, whatever their `deletedWith`.
9. **Bring back** never overwrites. If a thing with the same name was made in the meantime, keep both and say so. If the value must be unique
   (a code), ask for a new one before returning it. If the record it belongs to is in the trash too, offer to bring back both.
10. Tell the person in one sentence: the trash protects against a mistaken delete, not against a lost phone or cleared browser data. That needs a backup.

## Common mistakes
- One forgotten place that reads all records: the deleted thing is missing in the list and still counted in the total.
- Photos removed at the first delete, so the record comes back without them. They go only with the final removal.
- Counting days by calendar date: the clock change or another time zone moves the limit.
- A negative age, because the clock of the device was wrong: treat it as deleted just now, never as expired.
- A repeated delete that moves `deletedAt` and prolongs the time.

## Test
- With a fixed "now": on day 29 the record is in the trash, on day 31 it is not, and its photos and items are gone too.
- A deleted record is not in the list, the total, the search or the export; after "Bring back" it is in all of them again.
- A record with items comes back with the same items, without the one deleted earlier on its own.
- Bringing back when a thing with the same name exists: both are there, nothing is overwritten.
- Delete an item, then its record. "Delete now" on the record, and in a second run the clean-up on day 31, leave no item without its record.
- With an import: import, delete one row, import the same file again, bring the row back: there is one record with that code.
- "Delete now" leaves nothing of the record in the storage. Old data without `deletedAt` is all visible.
- By hand: delete, close the app, open it again and bring the thing back.

## Never
- Empty the trash early to make room without asking.
- Say "deleted" about personal data that is still in the trash: say where it is, how long, and that "Delete now" removes it.
- Promise that the clean-up happens on the exact day while the app is closed.

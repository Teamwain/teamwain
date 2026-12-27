---
id: photos
version: 3
profiles: web-pwa
when: A record needs a picture taken or chosen on a phone.
asks.cs: Stačí, aby fotky zůstaly jen v tomto zařízení, nebo je mají vidět i ostatní?
asks.en: Is it enough for photos to stay on this device only, or should others see them too?
asks.de: Reicht es, wenn die Fotos nur auf diesem Gerät bleiben, oder sollen andere sie auch sehen?
---
# Photos from a phone

If others must see the photos, this block is not enough: it needs a server with sign-in. Say so before building.

## Steps
1. `<input type="file" accept="image/*">`. Add `capture="environment"` only if picking from the gallery must not be possible.
2. Decode with `createImageBitmap(file)`; its default follows the orientation stored in the photo.
3. Draw on a canvas with the long side at most 1600 px (never enlarge), then `toBlob('image/jpeg', 0.8)`. This also drops the location stored in the photo.
4. Store the `Blob` in IndexedDB, linked to its record, in a database named after the project (the name of the repository); keep a small thumbnail for lists.
5. Limits as named constants: size per photo after resizing and number of photos. Tell the person when a limit is reached.
6. Ask for `navigator.storage.persist()`, watch `navigator.storage.estimate()`, catch the quota error on every write.
7. Deleting a record deletes its photos. If the app has a trash (block `trash`), only the final removal does. Revoke object URLs that are no longer shown.
8. Tell the person in one sentence: photos are only on this device; clearing browser data or losing the phone loses them. Offer a backup.
   On iPhone, Safari also deletes a site's storage after 7 days of browser use without a visit to it (https://webkit.org/tracking-prevention/);
   an app added to the Home Screen counts its own days. Advise "Add to Home Screen" and a backup when the first photo is added, not after a loss.
   An app at `<owner>.github.io` shares its storage with all other apps of the owner and with every preview of a change: confidential photos only on an own domain with `"app": { "previews": false }`.

## Common mistakes
- `localStorage` or base64 strings: the space runs out after a few photos.
- Storing the original from the camera.
- A file the browser cannot decode (some HEIC files) ending in silence instead of a message.

## Test
- The size calculation: wide, tall, and already small pictures.
- The limit and a failing write show a message and keep the rest of the record.
- A portrait photo from a real phone stays upright; it is still there after reload.

## Never
- Upload photos anywhere unless the assignment says so.
- Delete or overwrite stored photos to make room without asking.

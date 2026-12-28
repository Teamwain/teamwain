// core/messages/lang.mjs — language of the notification texts (T7i, issue #203). The functions of core/messages take an optional `lang`;
// without it they write `cs` (an existing project = today's texts, parity with the upstream factory). Callers pass `pickLanguage({ config })`.
import { translator, isLanguage, LEGACY_LANGUAGE } from '#core/i18n/index.mjs';

/** `t` of the `messages` catalog bound to a language (unknown / missing language = `cs`): `const tr = msg(lang); tr('captain.merged', { … })`. */
export const msg = (lang) => translator(isLanguage(lang) ? lang : LEGACY_LANGUAGE);

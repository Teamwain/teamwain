// core/intake/texts/index.mjs — the reader in the other languages of the wizard (T89g, #1077): <lang>.mjs = `reader` (the sentences of xlsx/texts.mjs) and `topics` (the warnings and consents of
// sensitive.mjs). cs, en and de stay in those two files, the roles of a project read them there. The page for a file gets only ONE of these (scripts/wizard/file-page.mjs), never all of them.
// The versions of the consents are the ones in sensitive.mjs: a consent has to say exactly the same in every language.
import { texts as da } from './da.mjs';
import { texts as es } from './es.mjs';
import { texts as fi } from './fi.mjs';
import { texts as fr } from './fr.mjs';
import { texts as it } from './it.mjs';
import { texts as ja } from './ja.mjs';
import { texts as ko } from './ko.mjs';
import { texts as nb } from './nb.mjs';
import { texts as nl } from './nl.mjs';
import { texts as pl } from './pl.mjs';
import { texts as ptBR } from './pt-BR.mjs';
import { texts as sv } from './sv.mjs';
import { texts as zhTW } from './zh-TW.mjs';

export const MORE = Object.freeze({ da, es, fi, fr, it, ja, ko, nb, nl, pl, 'pt-BR': ptBR, sv, 'zh-TW': zhTW });

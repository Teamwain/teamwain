// core/protocol/tokens.mjs — the ONE registry of protocol tokens (T7b, issue #191): queue labels and the headings of agent comments.
// A token has a language-neutral ID and one display text per language. The rules (docs/rozhodnuti/T7-jazyky.md):
//   - READ  through `accepts(id, wq)` / `startsWithMark` / `includesMark`: every language variant + the label values of the project data (`deploy/work-queue.json`),
//     so a project with Czech labels (the upstream factory) keeps working next to an English one.
//   - WRITE through `emit(id, lang)`: the text in the language of the project (`pickLanguage` of core/i18n). No language = `cs` (an existing project, parity).
// Neutral tokens that are the same in every language (`chat-ok`, `prompt-meta`, `<!-- recenzent:… -->`, the label `prompt`) are NOT in the registry on purpose.
// IDs of the queue states (`navrh`, `pripraveno`, `bezi`, `review`, `slouceno`, `blokovano`) are the keys of the project data (format of the upstream) and never change.

/** Language of an existing project without `project.language` (same value as LEGACY_LANGUAGE of core/i18n; kept here so the registry has no import cycle). */
export const TOKEN_FALLBACK_LANGUAGE = 'cs';

/** id -> { cs, en }. The `cs` texts are today's literals, character for character (parity). The `en` names are proposals (Chat approves them in review). */
const BASE_TOKENS = ({
  // queue state labels (the id after `label.` is the key of `labels.state` in work-queue.json)
  'label.navrh': { cs: 'prompt:navrh', en: 'prompt:draft' },
  'label.pripraveno': { cs: 'prompt:pripraveno', en: 'prompt:ready' },
  // T35k (#1169): "waiting for its turn" in the shared queue of more projects. NOT in `stateLabelsFor` / `labels.state`: the label itself is the switch (core/dispatch/approve-reply.mjs), so `init` must never create it.
  'label.veFronte': { cs: 'prompt:ve-fronte', en: 'prompt:queued' },
  'label.bezi': { cs: 'prompt:bezi', en: 'prompt:running' },
  'label.review': { cs: 'prompt:review', en: 'prompt:review' },
  'label.slouceno': { cs: 'prompt:slouceno', en: 'prompt:merged' },
  'label.blokovano': { cs: 'prompt:blokovano', en: 'prompt:blocked' },
  // headings of agent comments (first line of the comment)
  'heading.report': { cs: '## REPORT pro Chat', en: '## REPORT for Chat' },
  'heading.reportOpravar': { cs: '## REPORT pro Chat — Opravář', en: '## REPORT for Chat — Fixer' },
  'heading.review': { cs: '## RECENZE', en: '## REVIEW' },
  'review.ok': { cs: '## RECENZE — OK', en: '## REVIEW — OK' },
  'review.approved': { cs: '## RECENZE — schváleno', en: '## REVIEW — approved' },
  'review.approvedVeto': { cs: '## RECENZE — schváleno (B, veto)', en: '## REVIEW — approved (B, veto)' },
  'review.fix': { cs: '## RECENZE — oprav', en: '## REVIEW — changes requested' },
  'review.needsChat': { cs: '## RECENZE — potřebuje Chat', en: '## REVIEW — needs Chat' },
  'review.waitSha': { cs: '## RECENZE — čeká na review-sha', en: '## REVIEW — waiting for review-sha' },
  'heading.approvalNotCounted': { cs: '## SCHVÁLENÍ — nepočítá se', en: '## APPROVAL — not counted' }, // T8g: self-approval at risk B in a team
  'review.dropped': { cs: '## RECENZE — čeká na review-sha (Dispečer)', en: '## REVIEW — waiting for review-sha (Dispatcher)' },
  'review.labelled': { cs: '## RECENZE — štítek Dispečerem', en: '## REVIEW — label by Dispatcher' },
  'review.approvedA': { cs: '## RECENZE — schváleno (riziko A)', en: '## REVIEW — approved (risk A)' },
  'review.approvedANoLabel': { cs: '## RECENZE — schváleno (riziko A), bez štítku', en: '## REVIEW — approved (risk A), no label' },
  'review.riskB': { cs: '## RECENZE — riziko B, review dělá Chat', en: '## REVIEW — risk B, Chat does the review' },
  'review.person': { cs: '## RECENZE — riziko B, čeká na vás', en: '## REVIEW — risk B, waits for you' }, // CH30: a clean review in a project without a Chat
  'heading.day': { cs: '## DEN', en: '## DAY' },
  'heading.dayStop': { cs: '## DEN — STOP', en: '## DAY — STOP' },
  'heading.start': { cs: '## START', en: '## START' },
  'heading.queueRevision': { cs: '## Revize fronty', en: '## Queue revision' },
  // T7r: headings and machine-read lines of the assignment review, the night / day shift, the captain and the Fixer REPORT (read through `accepts`, written through `emit`)
  'heading.taskReview': { cs: '## REVIZE ZADÁNÍ', en: '## TASK REVIEW' },
  'heading.taskReviewOutOfScope': { cs: '## REVIZE ZADÁNÍ — mimo rozsah', en: '## TASK REVIEW — out of scope' },
  'word.verdictLine': { cs: 'Verdikt', en: 'Verdict' },
  'word.lastIncludedLine': { cs: 'Poslední zahrnutý komentář', en: 'Last included comment' },
  'word.holes': { cs: 'DÍRY', en: 'HOLES' },
  'heading.scopeExtension': { cs: '## Rozšíření rozsahu', en: '## Scope extension' },
  'heading.chatDecision': { cs: '## Rozhodnutí Chatu', en: '## Chat decision' },
  'heading.watchDecision': { cs: '## Rozhodnutí Hlídky', en: '## Watch decision' },
  'heading.night': { cs: '## NOC', en: '## NIGHT' },
  'heading.nightReservation': { cs: '## NOC rezervace', en: '## NIGHT reservation' },
  'heading.nightCancelled': { cs: '## NOC rezervace-zrušena', en: '## NIGHT reservation-cancelled' },
  'heading.nightSuspicious': { cs: '## NOC — zadání vypadá podezřele', en: '## NIGHT — the assignment looks suspicious' },
  'heading.reportDorovnani': { cs: '## REPORT pro Chat — Dorovnání', en: '## REPORT for Chat — Rebase' },
  'word.nightPrefix': { cs: 'NOC:', en: 'NIGHT:' },
  'word.dayPrefix': { cs: 'DEN:', en: 'DAY:' },
  'word.noPr': { cs: 'bez PR', en: 'no PR' },
  'word.reasonWord': { cs: 'důvod', en: 'reason' },
  'word.nothingToStart': { cs: 'nic ke spuštění', en: 'nothing to start' },
  'text.invalidPayload': { cs: 'DISPEČER: neplatný payload', en: 'DISPATCHER: invalid payload' },
  // the same text in both languages on purpose: the Dispatcher readers (core/dispatch, outside the touches of T7r) still match the literal `mimo-touches:` (patch: REPORT of #215)
  'word.outsideTouches': { cs: 'mimo-touches:', en: 'outside-touches:' },
  'word.workflowGuard': { cs: 'Strážce workflow:', en: 'Workflow guard:' },
  'word.screensLine': { cs: 'Obrazovky', en: 'Screens' }, // T183 (#1389): the line `Obrazovky: /, /sklad`, the screens the preview of a pull request takes pictures of
  'word.missingInTask': { cs: 'Co v zadání chybělo nebo nesedělo', en: 'What was missing or did not fit in the task' },
  'text.captain.blocked': { cs: '🚫 Kapitán sloučení tohle PR do okna nevzal.', en: '🚫 The merge captain did not take this PR into the window.' },
  'text.captain.reasonLabel': { cs: '**Důvod:**', en: '**Reason:**' },
  'text.captain.runLabel': { cs: 'Běh:', en: 'Run:' },
  // required sections of a task (issue) body, `sections.required` of work-queue.json (T7q); the same text in both languages is one neutral token
  'section.context': { cs: '## KONTEXT', en: '## CONTEXT' },
  'section.step0': { cs: '## KROK 0', en: '## STEP 0' },
  'section.criteria': { cs: '## Kritéria přijetí', en: '## Acceptance criteria' },
  'section.production': { cs: '## Ověření v produkci', en: '## Production verification' },
  'section.stop': { cs: '## STOP', en: '## STOP' },
  'section.doNot': { cs: '## DO NOT', en: '## DO NOT' },
  'section.report': { cs: '## REPORT', en: '## REPORT' },
  // texts of the starter data files that depend on the language (descriptions of the priority classes, the `shared` note, the pattern of the security criterion; T7q).
  // They are pasted into JSON text: no ASCII double quote, a regex keeps a doubled backslash.
  'text.metaShared': { cs: 'seznam cest „jeden soubor na záznam“ (např. záznam registru zapojení), které se do kolize touches nepočítají', en: 'list of “one file per record” paths (e.g. a wiring register record) that do not count in the touches collision' },
  'text.criteriaPattern': { cs: '(ověř\\\\w*\\\\s+(volající|identit|autent)|volající|autentizac|autoriz|app check|z klienta|klientsk|limit\\\\w*\\\\s+vol|rate.?limit)', en: '(verif\\\\w*\\\\s+(caller|identity|auth)|caller|authenticat|authoriz|app check|from the client|client-side|limit\\\\w*\\\\s+call|rate.?limit)' },
  'text.class.opravaProdukce': { cs: 'issue má GitHub štítek z deploy/release-train.json → labels.<match.oprava-produkce.releaseTrainLabel> (hotfix)', en: 'the issue has the GitHub label from deploy/release-train.json → labels.<match.oprava-produkce.releaseTrainLabel> (hotfix)' },
  'text.class.deadline': { cs: 'hlavička má pole deadline', en: 'the header has the field deadline' },
  'text.class.c8': { cs: 'label v hlavičce odpovídá match.c8.labelPattern (C8, C8-rez1; ne C80)', en: 'the label in the header matches match.c8.labelPattern (C8, C8-slice1; not C80)' },
  'text.class.ostatni': { cs: 'všechno ostatní', en: 'everything else' },
  // words of the verdict inside a review heading (matched case-insensitively anywhere in the first line)
  'word.fix': { cs: 'oprav', en: 'changes requested' },
  'word.approved': { cs: 'schváleno', en: 'approved' },
  'word.needsChat': { cs: 'potřebuje Chat', en: 'needs Chat' },
  'word.riskB': { cs: 'riziko B', en: 'risk B' },
});

// T13d: `de` uses the `en` texts: labels and protocol headings are technical identifiers and stay English-named in a German project (a translated variant would break the readers).
export const TOKENS = Object.freeze(Object.fromEntries(Object.entries(BASE_TOKENS).map(([id, e]) => [id, Object.freeze({ ...e, de: e.en })])));
export const TOKEN_IDS = Object.freeze(Object.keys(TOKENS));
const LANGS = Object.freeze(['cs', 'en', 'de']);
const isKnownLang = (l) => LANGS.includes(l);
const entry = (id) => {
  const e = TOKENS[id];
  if (!e) throw new Error(`unknown protocol token "${id}"`);
  return e;
};

/** The text of a token in a language (unknown or missing language = `cs`, the existing-project default). */
export const emit = (id, lang) => entry(id)[isKnownLang(lang) ? lang : TOKEN_FALLBACK_LANGUAGE];

/**
 * Every text the token may appear as when READING: cs + en + (for `label.<state>`) the value from the project data `wq.labels.state` (work-queue.json).
 * Order: cs, en, project; no duplicates. @returns {string[]}
 */
export function accepts(id, wq) {
  const e = entry(id);
  const out = [...new Set(LANGS.map((l) => e[l]))];
  if (id.startsWith('label.')) {
    const fromData = wq?.labels?.state?.[id.slice('label.'.length)];
    if (typeof fromData === 'string' && fromData !== '' && !out.includes(fromData)) out.push(fromData);
  }
  return out;
}

/** The label of a queue state for WRITING: the project data first (the project decides), else the token in the language. */
export const stateLabel = (state, wq, lang) => wq?.labels?.state?.[state] ?? emit(`label.${state}`, lang);

/** `text` (CRLF-normalised) starts with the token — or with any of the tokens/strings in a list. `mark` = an id of the registry is NOT looked up; pass `accepts(id)`. */
export const startsWithMark = (text, mark) => {
  const t = String(text ?? '').replace(/\r\n?/g, '\n');
  return [].concat(mark).some((m) => t.startsWith(m));
};
/** The first line of `text` contains a word of the list (case-insensitive). */
export const includesWord = (line, words) => {
  const l = String(line ?? '').toLowerCase();
  return [].concat(words).some((w) => l.includes(String(w).toLowerCase()));
};
/** `text` contains any of the marks (for comment bodies written by agents). */
export const includesMark = (text, marks) => [].concat(marks).some((m) => String(text ?? '').includes(m));

/** The label names of the queue states for a language: { navrh, pripraveno, bezi, review, slouceno, blokovano } (what `init` writes into the starter work-queue.json). */
export const stateLabelsFor = (lang) => Object.fromEntries(['navrh', 'pripraveno', 'bezi', 'review', 'slouceno', 'blokovano'].map((s) => [s, emit(`label.${s}`, lang)]));

/** Regex source matching any accepted variant of an id (for the few regexes over headings). */
export const markPattern = (id) => accepts(id).map((m) => m.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');

/**
 * Every spelling of a heading that is a token of the registry (any language): `## KONTEXT` -> [`## KONTEXT`, `## CONTEXT`]. A heading that is no token (a project's own) -> itself only.
 * This is how a validator reads the sections of a task: a project with Czech sections and one with English ones both work (`accepts` for a heading the project data names).
 */
export function headingVariants(heading) {
  const hit = Object.values(TOKENS).find((e) => LANGS.some((l) => e[l] === heading));
  return hit ? [...new Set(LANGS.map((l) => hit[l]))] : [heading];
}

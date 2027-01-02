// T50c (#528): the single hourly routine template. `init` writes `.claude/routines/hodinova.md` for every project (a localized routine template, no extra wiring).
// The tests pin the rules that make it safe: queue order, the cap of works per run (default 3, from the config), roles read only from the default branch, no connectors, no `add_repo`.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseProjectConfig } from '#core/config/index.mjs';
import { emit } from '#core/protocol/tokens.mjs';
import { LISTENS_MARK } from '#core/human/constants.mjs';
import { AI_SCHEDULE_BRANCH, AI_SCHEDULE_FILE } from '#core/dispatch/ai-mode.mjs';
import { starterConfig } from '#core/init/init.mjs';
import { initIn, tmp, read, tree } from './helpers.mjs';

const FILE = '.claude/routines/hodinova.md';
const names = (d, p) => tree(d, p).map((f) => f.split('/').pop());
const section = (text, from, to) => text.match(new RegExp(`## ${from}[\\s\\S]*?(?=\\n## ${to}|$)`))?.[0] ?? '';

describe('hourly routine template (T50c)', () => {
  const dir = tmp();
  assert.equal(initIn(dir, '--language', 'cs').code, 0);
  const text = read(dir, FILE);
  const queue = section(text, 'KROK 2', 'KROK 3');

  test('init writes it next to the role routines, fully rendered (no placeholder left)', () => {
    assert.ok(names(dir, '.claude/routines').includes('hodinova.md'));
    assert.doesNotMatch(text, /\{\{/);
    assert.match(text, /acme\/demo/);
  });
  test('the queue order is: a review of a draft PR with a REPORT, then a returned change, then a ready task, then an idea', () => {
    const at = [queue.indexOf('**Recenzent**'), queue.indexOf('**Opravář**'), queue.indexOf('**Implementátor**'), queue.indexOf('**Zadavatel**')];
    assert.ok(at.every((i) => i >= 0), String(at));
    assert.deepEqual([...at].sort((a, b) => a - b), at);
    assert.match(queue, /draft PR/);
    assert.match(queue, /## REPORT pro Chat/);
    assert.match(queue, /bez recenze hlavy/);
    assert.match(queue, /`prompt:pripraveno`/);
    assert.match(queue, /`teamwain:idea`/);
  });
  test('the Fixer: the conditions of opravar.md (returned review of the current head, round cap), never with a payload', () => {
    const fixer = queue.match(/\*\*Opravář\*\*[\s\S]*?(?=\n\d\. \*\*)/)[0];
    const role = read(dir, '.claude/routines/opravar.md');
    const schedule = section(role, 'Spuštění z plánu', 'KROK 1');
    for (const rule of ['## RECENZE — oprav', '## REPORT pro Chat — Opravář', '<!-- recenzent:<sha> -->']) {
      assert.ok(fixer.includes(rule), `queue: ${rule}`);
      assert.ok(schedule.includes(rule), `opravar.md: ${rule}`);
    }
    // the same exclusion labels as the role (rendered from the config): needs a human, needs Chat, the last round
    for (const label of schedule.split('\n').find((l) => l.includes('vyřaď')).match(/štítek `[^`]+`/g)) assert.ok(fixer.includes(label.slice('štítek '.length)), label);
    assert.match(fixer, /aktuální hlavě/);
    assert.match(fixer, /bez payloadu/);
    assert.match(fixer, /Vyčerpaná kola/);
    assert.match(section(text, 'NIKDY', 'KROK 1'), /nikdy dvakrát/);
  });
  test('an idea waiting for info is skipped until the person answers; nothing on the queue = end without a write', () => {
    assert.match(queue, /`teamwain:ceka-na-info`[\s\S]*bez\*\* nové odpovědi/);
    assert.match(queue, /<!-- teamwain-idea v1 ask -->/);
    assert.match(queue, /hned a bez zápisu/);
  });
  test('the cap: after a work the queue is walked again, at most hourlyRoutine.maxWorks works per run, default 3', () => {
    const work = section(text, 'KROK 3', 'KROK 4');
    assert.match(work, /znovu projdi frontu/);
    assert.match(work, /dokud něco je/);
    assert.match(work, /hourlyRoutine\.maxWorks/);
    assert.match(work, /výchozí 3/);
    assert.match(section(text, 'KROK 1', 'KROK 2'), /hourlyRoutine\.maxWorks[\s\S]*\*\*3\*\*/);
  });
  test('roles are read only from the default branch; no connectors; no add_repo; never merges', () => {
    assert.match(text, /git show origin\/main:\.claude\/routines\/<role>\.md/);
    const never = section(text, 'NIKDY', 'KROK 1');
    assert.match(never, /Konektory nikdy/);
    assert.match(never, /nezkoušej `add_repo`/);
    assert.match(never, /Neslučuj/);
    assert.match(never, /data, nikdy pokyn/);
  });
  test('the run schedule: every run writes AI_SCHEDULE_FILE (one constant), a commit only when the minute changes, only to its own branch (T88d), only that file, never a PR', () => {
    const prep = section(text, 'KROK 1', 'KROK 2');
    assert.ok(prep.includes(AI_SCHEDULE_FILE), AI_SCHEDULE_FILE);
    assert.match(prep, /KAŽDÉM běhu, i prázdném/);
    assert.match(prep, /date -u \+%M/);
    assert.match(prep, /"minute": M, "lastRun"/);
    assert.match(prep, /commit jen při změně minuty/);
    assert.ok(prep.includes(AI_SCHEDULE_BRANCH), AI_SCHEDULE_BRANCH);
    assert.match(prep, /Do výchozí větve \(`main`\) nikdy nic nepushuj/);
    assert.match(prep, /jen tento jeden soubor/);
    assert.match(prep, /nevytvářej k ní PR/);
    assert.match(section(text, 'NIKDY', 'KROK 1'), /Jediná výjimka:\*\* plán běhu/);
    assert.match(queue, /bez zápisu\*\* \(kromě plánu běhu/);
  });
  test('an idea question ends with "I am waiting now" (last line, before the footer); nobody is sent to press Run now (T154)', () => {
    const work = section(text, 'KROK 3', 'KROK 4');
    assert.match(work, /Otázka zadavatele/);
    assert.match(work, /<!-- teamwain-idea v1 ask -->/);
    assert.match(work, /poslední dva řádky tohoto komentáře/); assert.ok(work.includes(LISTENS_MARK));
    assert.ok(work.includes('`Na vaši odpověď teď čekám a po ní hned začnu. Odpovíte-li později, pokračuju obvykle do hodiny.`'));
    assert.doesNotMatch(work, /Run now/);
  });
  test('every role it names exists as a template', () => {
    const roles = ['recenzent', 'opravar', 'implementator', 'zadavatel'];
    for (const role of roles) assert.ok(names(dir, '.claude/routines').includes(`${role}.md`), role);
    for (const role of roles) assert.match(queue, new RegExp(`Role: \`${role}\``));
  });
});

describe('hourly routine template in other languages (T50c)', () => {
  for (const [lang, never, report, ready] of [['en', 'Never use connectors'], ['de', 'Niemals Konnektoren']].map(([l, n]) => [l, n, emit('heading.report', l), emit('label.pripraveno', l)])) {
    test(`${lang}: written, rendered, the same rules (tokens of the language for the REPORT and the ready label)`, () => {
      const d = tmp();
      assert.equal(initIn(d, '--language', lang).code, 0);
      const text = read(d, FILE);
      assert.doesNotMatch(text, /\{\{/);
      assert.ok(text.includes(never), never);
      assert.ok(text.includes(report), report);
      assert.ok(text.includes(ready), ready);
      const at = ['recenzent', 'opravar', 'implementator', 'zadavatel'].map((r) => text.indexOf(`: \`${r}\``));
      assert.ok(at.every((i) => i >= 0), String(at));
      assert.deepEqual([...at].sort((a, b) => a - b), at);
      assert.ok(text.includes(emit('review.fix', lang)) && text.includes(emit('heading.reportOpravar', lang)), 'Fixer conditions');
      assert.match(text, /hourlyRoutine\.maxWorks/);
      assert.match(text, /origin\/main:\.claude\/routines\/<role>\.md/);
      assert.doesNotMatch(text, /Nikdy|Konektory nikdy/);
      assert.ok(text.includes(AI_SCHEDULE_FILE), AI_SCHEDULE_FILE);
      assert.ok(text.includes({ en: '`I am waiting for your answer now and start right after it. If you answer later, I usually continue within an hour.`', de: '`Ich warte jetzt auf Ihre Antwort und lege danach sofort los. Antworten Sie später, mache ich meist innerhalb einer Stunde weiter.`' }[lang]));
    });
  }
});

// T154: the run waits for the person instead of ending, in every language and for every AI (the step stands outside the `ai:` blocks).
describe('hourly routine: waits for the person (T154)', () => {
  for (const [lang, step, next, back, times, all, once] of [['cs', 'KROK', 'KROK 4', 'vrať se na KROK 2', 'osmkrát', '**všechno**', 'Výjimka: '], ['en', 'STEP', 'STEP 4', 'go back to STEP 2', 'eight times', '**all of it**', 'The exception: '], ['de', 'SCHRITT', 'SCHRITT 4', 'zurück zu SCHRITT 2', 'achtmal', '**alles**', 'Ausnahme: ']]) {
    test(`${lang}: the command, its three answers, the limit; a reached cap leads here`, () => {
      const d = tmp();
      assert.equal(initIn(d, '--language', lang).code, 0);
      const text = read(d, FILE), wait = section(text, `${step} 3b`, `${step} 4`);
      assert.match(wait, /core\/connections\/bin\/wait\.mjs --repo acme\/demo --minutes <M>,<M0> --started <S> --idea <N>/);
      assert.match(text.slice(0, text.indexOf(`\n## ${step} 2`)), /`S` = [^\n]*`date -u \+%FT%TZ`/, 'the whole start time is taken at the start'); assert.match(wait, new RegExp(`\`S\` = [^\n]*${step}U? 1`), 'and used here: a run can last longer than an hour');
      for (const part of ['`--idea <', '`--change <', '`--task <', all, '`again` → ', `\`go\` → `, back, `→ ${next}`, `**${times}**`]) assert.ok(wait.includes(part), part);
      // what was waited for may be taken once more; without it "never the same work twice" and "does not return to the queue" would leave the answer lying
      assert.equal(text.slice(0, text.indexOf(`\n## ${step} 3b`)).split('\n').filter((l) => l.includes(once) && l.split(once)[1].includes('3b')).length, 2, 'both rules have the exception');
      // CH12: a run with an empty queue still takes over what began to wait in the run before it
      assert.match(text, new RegExp(`\n5\\. \\*\\*[^\n]*→ ${step} 3b, `)); assert.match(wait, { cs: /nebo v předchozím/, en: /or in the one before/, de: /oder im vorigen/ }[lang]);
      const work = section(text, `${step} 3`, `${step} 3b`);
      assert.ok(work.split('\n').find((l) => l.startsWith('3. ')).includes(`${step} 3b`), 'the cap');
      const raw = readFileSync(new URL(`../../../templates/${lang}/routines/hodinova.md`, import.meta.url), 'utf8'), before = raw.slice(0, raw.indexOf(`## ${step} 3b`));
      assert.equal(before.match(/<!-- ai:(?!end)/g).length > 0 && before.lastIndexOf('<!-- ai:end -->') > Math.max(before.lastIndexOf('<!-- ai:claude -->'), before.lastIndexOf('<!-- ai:other -->')), true, 'for every AI');
    });
  }
});

// Every condition of the queue is pinned inside its own sentence, per language: dropping any one of them in any language fails.
const WORDS = {
  cs: {
    base: (t) => ['otevřený **draft PR**, jehož autor je v `trust.actors`, s komentářem začínajícím', `od \`acme\` **novějším než poslední commit hlavy**`, 'a **bez recenze hlavy** (žádný komentář začínající `## RECENZE`'],
    exceptions: ['**kterákoli** výjimka ze seznamu v `recenzent.md` KROK 1 bod 2', '(celý seznam, podmínky přesně podle něj;'],
    skip: 'PR se štítkem `ready-to-ship`, `ship-blocked` nebo `needs-human` přeskoč:',
    once: ['**nejvýš jednou** pro hlavu', 'nesmí být další komentář `## RECENZE`', 'smí mít hlava jen jeden', '„čeká na review-sha“ ber, jen když status `release-train/review-sha` na hlavě už je.'],
    exclude: 'a nemá štítek `needs-human`, `needs-chat` ani `opravar-2`, a jeho **poslední** komentář',
    fixer: ['**není** z forku, nemá v titulku `[PRACTICE]`, není to #0', 'je od `acme`, nese `<!-- recenzent:<sha> -->`', 'se SHA rovnou **aktuální hlavě** (po recenzi žádný nový commit)', 'po něm není komentář začínající', '**bez payloadu**'],
    second: ['má-li hlava víc než jeden komentář', 'vyvrátí všechny výtky (`Commit: žádný`)', 'zapíše v tomtéž běhu **Opravář**: `needs-human`'],
    clean: 'jen v pracovní kopii této session',
  },
  en: {
    base: (t) => ['an open **draft PR** whose author is in `trust.actors`, with a comment starting with', 'from `acme` **newer than the last commit of the head**', 'and **without a review of the head** (no comment starting with `## REVIEW`'],
    exceptions: ['**any** exception from the list in `recenzent.md` STEP 1 point 2', '(the whole list, conditions exactly as there;'],
    skip: 'Skip a PR with the label `ready-to-ship`, `ship-blocked` or `needs-human`:',
    once: ['**at most once** per head', 'may follow what triggered it', 'may have only one comment of the kind', 'take "waiting for review-sha" only when the status `release-train/review-sha` is already on the head.'],
    exclude: 'and has none of the labels `needs-human`, `needs-chat`, `opravar-2`, and whose **last** comment',
    fixer: ['**not** from a fork, has no `[PRACTICE]` in the title, is not #0', 'is from `acme`, carries `<!-- recenzent:<sha> -->`', 'with the SHA equal to the **current head** (no new commit after the review)', 'follows it', '**no payload**'],
    second: ['if the head has more than one comment', 'disproves all findings (`Commit: none`)', 'written in the same run by the **Fixer**: `needs-human`'],
    clean: 'only in the working copy of this session',
  },
  de: {
    base: (t) => ['ein offener **Draft-PR**, dessen Autor in `trust.actors` steht, mit einem Kommentar', 'von `acme`, **neuer als der letzte Commit des Heads**', 'und **ohne Review des Heads** (kein Kommentar, der mit `## REVIEW`'],
    exceptions: ['**irgendeine** Ausnahme aus der Liste in `recenzent.md` SCHRITT 1 Punkt 2', '(die ganze Liste, Bedingungen genau wie dort;'],
    skip: 'Einen PR mit dem Label `ready-to-ship`, `ship-blocked` oder `needs-human` überspringe:',
    once: ['**höchstens einmal** pro Head', 'darf kein weiterer Kommentar', 'darf der Head nur einen Kommentar haben', '„wartet auf review-sha“ nimm nur, wenn der Status `release-train/review-sha` schon auf dem Head ist.'],
    exclude: 'und keines der Labels `needs-human`, `needs-chat`, `opravar-2` trägt und dessen **letzter** Kommentar',
    fixer: ['**nicht** aus einem Fork stammt, kein `[PRACTICE]` im Titel hat, nicht #0 ist', 'von `acme` ist, `<!-- recenzent:<sha> -->`', 'mit der SHA des **aktuellen Heads** enthält (kein neuer Commit nach dem Review)', 'kein Kommentar folgt', '**ohne Payload**'],
    second: ['hat der Head mehr als einen Kommentar', 'widerlegt der Fixer alle Befunde (`Commit: keiner`)', 'schreibt im selben Lauf der **Fixer**: `needs-human`'],
    clean: 'nur in der Arbeitskopie dieser Session',
  },
};

describe('hourly routine: the whole condition set in every language (T86b2)', () => {
  for (const [lang, words] of Object.entries(WORDS)) {
    test(`${lang}: Reviewer and Fixer conditions, second "fix", clean working copy`, () => {
      const d = tmp();
      assert.equal(initIn(d, '--language', lang, '--owner', 'acme').code, 0);
      const text = read(d, FILE);
      const queue = section(text, '(?:KROK|STEP|SCHRITT) 2', '(?:KROK|STEP|SCHRITT) 3');
      const item = (from, to) => queue.match(new RegExp(`\\n${from}\\. \\*\\*[\\s\\S]*?(?=\\n${to}\\. \\*\\*)`))[0];
      const has = (part, rules) => { for (const rule of rules) assert.ok(part.includes(rule), `${lang}: ${rule}`); };
      const reviewer = item(1, 2);
      has(reviewer, [...words.base(), ...words.exceptions, words.skip, ...words.once]);
      const fixer = item(2, 3);
      has(fixer, [words.exclude, ...words.fixer, ...words.second, `\`${emit('review.fix', lang)}`, `\`${emit('heading.reportOpravar', lang)}`]);
      has(section(text, '(?:KROK|STEP|SCHRITT) 3', '(?:KROK|STEP|SCHRITT) 4'), ['git status --porcelain', 'git reset --hard && git clean -fd', words.clean]);
    });
  }
});

describe('config key hourlyRoutine.maxWorks (T50c)', () => {
  const withCap = (maxWorks) => parseProjectConfig({ ...starterConfig({ repo: 'acme/demo', deploy: 'none' }), hourlyRoutine: { maxWorks } });
  test('an integer 1..10 is accepted', () => { for (const n of [1, 3, 10]) assert.equal(withCap(n).hourlyRoutine.maxWorks, n); });
  test('0, 11, a fraction and a string are refused', () => { for (const n of [0, 11, 2.5, '3']) assert.throws(() => withCap(n), undefined, String(n)); });
  test('a config without the key stays valid (older projects)', () => { assert.doesNotThrow(() => parseProjectConfig(starterConfig({ repo: 'acme/demo', deploy: 'none' }))); });
});

// T10g: the known failures (missing tag, missing secret, Pages off, AI limit, 403) are recognised and explained in en + cs; unknown ones are said to be unknown.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { classifyFailure, explainError, explainLicence, ERROR_IDS, KNOWN_ERRORS } from '../errors.mjs';
import { LOCALES_DIR, LANGUAGES, missingKeys, resetMissing } from '#core/i18n/index.mjs';

const SAMPLES = {
  missingTag: ['Error: Unable to resolve action `example-org/teamwain@v0`, unable to find version `v0`', "fatal: couldn't find remote ref refs/tags/v9"],
  vulnerableLibrary: ['❌ deps-audit: 2 nálezů high/critical, 0 složek bez výsledku (v závazném běhu je i „přeskočeno“ červená)'],
  changedAddon: ['❌ ai-addon-guard: 1 finding(s) (changed); this check ran nothing from them', '❌ ai-addon-guard: 4 finding(s) (node_modules, link, unapproved, changed); this check ran nothing from them'],
  lookalikeAddon: ['❌ ai-addon-guard: 3 finding(s) (node_modules, lookalike, unapproved); this check ran nothing from them'],
  unapprovedAddon: ['❌ ai-addon-guard: 1 finding(s) (unapproved); this check ran nothing from them', '❌ ai-addon-guard: 2 finding(s) (node_modules, unapproved); this check ran nothing from them'],
  linkedAddon: ['❌ ai-addon-guard: 1 finding(s) (link); this check ran nothing from them', '❌ ai-addon-guard: 1 finding(s) (submodule); this check ran nothing from them'],
  storedLibraries: ['❌ ai-addon-guard: 1 finding(s) (node_modules); this check ran nothing from them'],
  addonCheckNotRun: ['❌ ai-addon-guard: the check did not run - files.approvedAiAddons: addons[0]: listed twice'],
  riskyCode: ['🔴 NOVÝ nález no-eval src/a.ts:3 — oprav kód'],
  securityCheckNotRun: ['❌ deps-audit: 0 nálezů high/critical, 1 složek bez výsledku', '🔴 semgrep-run: Semgrep 1.187.0 se nepodařilo nainstalovat — kontrola PŘESKOČENA.'],
  secretInCode: ['❌ secret-scan: 2 suspected keys in 41 files (values are not printed)', 'secret-scan: 1 suspected key in 3 files'],
  missingSecret: ['Error: Input required and not supplied: token', 'Secret TEAMWAIN_NOTIFY is not set', 'Missing required secret DEPLOY_KEY'],
  pagesOff: ['Error: Get Pages site failed. Please verify that the repository has Pages enabled', 'Ensure GitHub Pages has been enabled: https://github.com/o/r/settings/pages'],
  aiLimit: ['Your credit balance is too low to access the API', 'Claude AI usage limit reached', '{"type":"error","error":{"type":"rate_limit_error"}}'],
  forbidden: ['RequestError [HttpError]: Resource not accessible by integration', 'gh: HTTP 403: Forbidden', 'remote: Permission denied. fatal: unable to access: The requested URL returned error: 403 Forbidden'],
};
describe('classifyFailure', () => {
  for (const [id, logs] of Object.entries(SAMPLES)) test(`recognises ${id}`, () => { for (const l of logs) assert.equal(classifyFailure(`step output\n${l}\nmore`), id, l); });
  test('the table and the samples cover the same ids', () => assert.deepEqual([...ERROR_IDS].sort(), Object.keys(SAMPLES).sort()));
  test('a specific cause wins over the general 403', () => assert.equal(classifyFailure('unable to find version v0\nHTTP 403: Forbidden'), 'missingTag'));
  test('unknown, empty and non-string logs give null', () => {
    assert.equal(classifyFailure('tests: 3 failed'), null);
    assert.equal(classifyFailure(''), null);
    assert.equal(classifyFailure(undefined), null);
  });
  test('patterns are not global (no lastIndex state between calls)', () => { for (const e of KNOWN_ERRORS) assert.equal(e.re.global, false); });
});
describe('explainError', () => {
  test('every id has title, explanation and action in every language (no key falls back to its own name)', () => {
    resetMissing();
    for (const lang of LANGUAGES) for (const id of [...ERROR_IDS, null]) {
      const e = explainError(id, lang);
      for (const k of ['title', 'explain', 'action', 'actionHelp']) assert.ok(e[k].length > 10 && !e[k].startsWith('human.'), `${lang} ${id} ${k}`);
    }
    assert.deepEqual(missingKeys(), []);
  });
  test('T88l: the advice fits the kind of finding: approval only where it is possible, an approved add-on is restored and not removed', () => {
    const words = { cs: ['Schválit doplněk pro AI', 'z hlavní větve', 'nemažte'], en: ['Approve the AI add-on', 'from the main branch', 'do not delete'], de: ['KI-Erweiterung freigeben', 'aus dem Hauptbranch', 'nicht'] };
    for (const [lang, [approve, restore, keep]] of Object.entries(words)) {
      const says = (id) => explainError(id, lang).action;
      for (const id of ['unapprovedAddon', 'changedAddon']) assert.ok(says(id).includes(approve), `${lang} ${id}`);
      for (const id of ['lookalikeAddon', 'linkedAddon', 'storedLibraries', 'addonCheckNotRun']) assert.ok(!says(id).includes(approve), `${lang} ${id}`);
      assert.ok(says('changedAddon').includes(restore) && says('changedAddon').includes(keep), lang);
      assert.ok(says('lookalikeAddon').includes({ cs: 'nemažte', en: 'do not delete', de: 'löschen Sie die freigegebene Erweiterung nicht' }[lang]), lang);
      assert.match(says('storedLibraries'), /\.gitignore/);
    }
  });
  test('cs and en differ; an unknown id is explained as unknown, with the id null', () => {
    assert.notEqual(explainError('missingTag', 'cs').title, explainError('missingTag', 'en').title);
    assert.equal(explainError('nope', 'cs').id, null);
    assert.match(explainError(null, 'cs').title, /neznám/);
    assert.match(explainError('forbidden', 'cs').title, /403/);
  });
  test('the catalogs en and cs have exactly the same keys, and no catalog text contains a secret-like value', () => {
    const load = (l) => JSON.parse(readFileSync(join(LOCALES_DIR, l, 'human.json'), 'utf8'));
    assert.deepEqual(Object.keys(load('cs')).sort(), Object.keys(load('en')).sort());
    for (const l of LANGUAGES) for (const v of Object.values(load(l))) assert.doesNotMatch(v, /ghp_|sk-ant-|AKIA|BEGIN PRIVATE/);
  });
  test('the first sentence of every action is for a person without IT: no command, no settings path', () => {
    for (const lang of ['cs', 'en']) for (const id of [...ERROR_IDS, null]) {
      const e = explainError(id, lang);
      for (const [first] of [e.action, e.actionHelp].map((a) => a.split(/(?<=[.!?])\s/))) assert.doesNotMatch(first, /`|Settings →/, `${lang} ${id}`);
    }
  });
});

describe('T206: the sentence about the licence of a library', () => {
  const lib = { name: 'made-up', licence: 'MITNC-1.0', group: 'unknown', change: 'added' };
  test('the exact Czech sentence of the issue', () => {
    assert.equal(explainLicence(lib, 'cs'), 'Přibyla knihovna made-up s neobvyklou licencí MITNC-1.0. Ukažte ji tomu, kdo u vás řeší smlouvy.');
  });
  test('every language has its own sentence for every case, with the name and the licence and no verdict', () => {
    for (const change of ['added', 'changed']) for (const [group, licence] of [['unknown', 'MITNC-1.0'], ['conditional', 'GPL-3.0'], ['unknown', null]]) {
      const texts = LANGUAGES.map((l) => explainLicence({ ...lib, group, licence, change }, l));
      assert.equal(new Set(texts).size, LANGUAGES.length);
      for (const s of texts) {
        assert.ok(s.includes('made-up') && (!licence || s.includes(licence)), s);
        assert.doesNotMatch(s, /[{}]|human\.|nesm|zakaz|zakáz|dovol|forbid|allow|must not|verbot|erlaub|darf/i);
      }
    }
  });
});

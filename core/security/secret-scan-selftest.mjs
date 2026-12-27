// core/security/secret-scan-selftest.mjs - self test of the secret scan: fake keys are assembled at run time (no real-looking key rests in the repo).
// Ported from <upstream> scripts/security/secret-scan.mjs @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md).

import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { MAX_FILE_BYTES, TEAMWAIN_FIXTURES } from './secrets.mjs';
import { scanTree, formatFindings } from './secret-scan.mjs';

const rnd = (n, alphabet = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789') => Array.from({ length: n }, (_, i) => alphabet[(i * 7 + 3) % alphabet.length]).join('');
export function fakeKeys() {
  return {
    anthropic: ['sk-', 'ant-', 'api03-', rnd(40)].join(''),
    openai: ['sk-', 'proj-', rnd(48)].join(''),
    google: ['AI', 'za', rnd(35)].join(''),
    google2: ['AI', 'za', rnd(35).split('').reverse().join('')].join(''),
    meta: ['EA', 'A', rnd(80)].join(''),
    stripe: ['sk_', 'live_', rnd(28)].join(''),
    cloudflare: ['cf', 'ut_', rnd(40)].join(''),
    privateKey: ['-----BEGIN ', 'PRIVATE KEY', '-----'].join(''),
    serviceAccount: ['"private_', 'key": "', rnd(60), '"'].join(''),
    github: ['gh', 'p_', rnd(36)].join(''),
    resend: ['re', '_', rnd(8), '_', rnd(24)].join(''),
    botToken: [String(123456789), ':', 'AA', rnd(34)].join(''),
    slack: ['xo', 'xb-', rnd(24)].join(''),
    aws: ['AK', 'IA', rnd(16).toUpperCase()].join(''),
  };
}

export function runSelfTest() {
  const results = [];
  const check = (label, cond, detail = '') => results.push({ label, ok: Boolean(cond), detail });
  const keys = fakeKeys();
  const [DOCS, PK] = ['docs', 'pk_docs']; // skládané cesty: hardcoded-paths bere literál za odkaz na soubor
  const dir = mkdtempSync(join(tmpdir(), 'secret-scan-'));
  try {
    const put = (rel, text) => { const p = join(dir, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); };
    put(`${DOCS}/README.md`, `# Postup\n\nKlíč ke službě: ${keys.anthropic}\n`);
    put('config/a.json', `{ "key": "${keys.openai}" }\n`);
    put('infra/sa.json', `{ ${keys.serviceAccount} }\n`);
    put(`${PK}/x.md`, `token: ${keys.github}\n${keys.privateKey}\n`);
    put('src/bot.ts', `const t = '${keys.botToken}';\nconst r = '${keys.resend}';\nconst s = '${keys.slack}'; const a = '${keys.aws}';\n`);
    put('src/more.ts', `const m = '${keys.meta}';\nconst st = '${keys.stripe}';\nconst cf = '${keys.cloudflare}';\n`);
    put('site/firebase.ts', `const apiKey = '${keys.google}';\n`);
    put(`${DOCS}/ok.md`, 'Žádné klíče. Zástupné: sk-ant-xxxxxxxxxxxxxxxxxxxxxxxx, AIza... a "private_key": "..." jsou v pořádku.\n');
    put('dist/bundle.js', `var k = '${keys.anthropic}';\n`);
    put('assets/blob.bin', Buffer.concat([Buffer.from([0, 1, 2, 0]), Buffer.from(`xx ${keys.github} yy`), Buffer.from([0, 0])]));
    put('core/security/__tests__/fixtures/k.md', `${keys.anthropic}\n`);

    const res = scanTree(dir, [], TEAMWAIN_FIXTURES); // port: the excluded fixtures path is passed explicitly (review PR #77)
    const by = (file) => res.findings.filter((f) => f.file === file);
    check('klíč Anthropic v .md → nález (řádek 3, typ anthropic)', by(`${DOCS}/README.md`).some((f) => f.type === 'anthropic' && f.line === 3), JSON.stringify(res.findings));
    check('klíč OpenAI v .json → nález', by('config/a.json').some((f) => f.type === 'openai'));
    check('servisní účet v infra/*.json → nález', by('infra/sa.json').some((f) => f.type === 'service-account'));
    check('GitHub token a privátní klíč v pk_docs → 2 nálezy', by(`${PK}/x.md`).map((f) => f.type).sort().join() === 'github,private-key');
    check('Bot token, Resend, Slack a AWS v kódu → 4 nálezy', by('src/bot.ts').map((f) => f.type).sort().join() === 'aws,chat-bot-token,resend,slack');
    check('Meta (EAA…), Stripe (sk_live_) a Cloudflare tokeny se poznají', by('src/more.ts').map((f) => f.type).sort().join() === 'cloudflare,meta,stripe', JSON.stringify(by('src/more.ts')));
    check('Google API klíč se hlásí (výjimka jen přes allowlist)', by('site/firebase.ts').some((f) => f.type === 'google-api'));
    check('zástupné hodnoty (xxxx, ..., "...") se nehlásí', by(`${DOCS}/ok.md`).length === 0);
    check('dist/ se nevylučuje jménem (v tomhle stromu bez gitu se čte)', by('dist/bundle.js').length === 1);
    check('soubor s NUL se nepřeskakuje: klíč v binárním souboru se najde', by('assets/blob.bin').some((f) => f.type === 'github'), JSON.stringify(by('assets/blob.bin')));
    check('fixtury sebetestu se nečtou', !res.findings.some((f) => f.file.includes('fixtures')));

    const fp = by('site/firebase.ts')[0]?.fp;
    const rule = { file: 'site/firebase.ts', type: 'google-api', fingerprint: fp, reason: 'veřejný Firebase web config (apiKey je určený pro prohlížeč)' };
    const allowed = scanTree(dir, [rule]);
    check('allowlist (soubor + typ + otisk + důvod) potlačí nález', !allowed.findings.some((f) => f.file === 'site/firebase.ts') && allowed.allowed === 1);
    check('allowlist bez důvodu neplatí', scanTree(dir, [{ ...rule, reason: '' }]).findings.some((f) => f.file === 'site/firebase.ts'));
    check('allowlist bez otisku neplatí', scanTree(dir, [{ ...rule, fingerprint: undefined }]).findings.some((f) => f.file === 'site/firebase.ts'));
    put('site/firebase.ts', `const apiKey = '${keys.google}';\nconst second = '${keys.google2}';\n`);
    const second = scanTree(dir, [rule]);
    check('NOVÝ klíč v už povoleném souboru se hlásí (výjimka je na hodnotu, ne na soubor)', by('site/firebase.ts').length === 1 && second.findings.filter((f) => f.file === 'site/firebase.ts').length === 1 && second.allowed === 1, JSON.stringify(second.findings));

    put('big/huge.dat', Buffer.alloc(MAX_FILE_BYTES + 1, 65));
    const big = scanTree(dir);
    check('soubor nad limit není tiše přeskočen: nález unscanned', big.findings.some((f) => f.file === 'big/huge.dat' && f.type === 'unscanned'));
    check('unscanned jde povolit jen výslovnou výjimkou', !scanTree(dir, [{ file: 'big/huge.dat', type: 'unscanned', fingerprint: 'size', reason: 'velký datový soubor bez textu, ručně ověřeno' }]).findings.some((f) => f.type === 'unscanned'));

    const printed = JSON.stringify(res.findings) + formatFindings(res.findings);
    const leaks = Object.values(keys).filter((k) => k.length > 8 && printed.includes(k.slice(0, 9)));
    check('hodnota klíče se ve výstupu neobjeví (jen prvních 4 znaků a otisk)', leaks.length === 0, `uniklo ${leaks.length}`);
    check('prefix v nálezu má právě 4 znaky a otisk 12 hex', res.findings.every((f) => f.prefix.length === 4 && /^[0-9a-f]{12}$/.test(f.fp)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return results;
}



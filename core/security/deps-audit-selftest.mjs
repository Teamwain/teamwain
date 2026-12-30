// Ported from <upstream> scripts/security/deps-audit.mjs (runSelfTest) @ 8e2a2651357968b9afe7009bccd2138089b9f61a (UPSTREAM.md)
// core/security/deps-audit-selftest.mjs - self test on synthetic `npm audit` outputs (no network, no npm). Folder names in the fixtures are neutral.
import { evaluateAudit, allowEntryProblems, decideStrictness } from './deps-audit-eval.mjs';
import { newLicences } from './licences.mjs';

export function runSelfTest() {
  const results = [];
  const check = (label, cond, detail = '') => results.push({ label, ok: Boolean(cond), detail });
  const today = '2026-10-20';
  const G1 = 'GHSA-aaaa-bbbb-cccc';
  const G2 = 'GHSA-dddd-eeee-ffff';
  const adv = (name, severity, id = G1) => ({ source: 1, name, title: 'Fixture advisory', url: `https://github.com/advisories/${id}`, severity });
  const vuln = (name, severity, id = G1) => ({ name, severity, via: [adv(name, severity, id)] });
  const doc = (...vs) => ({ auditReportVersion: 2, vulnerabilities: Object.fromEntries(vs.map((v) => [v.name, v])) });
  const allow = (extra = {}) => ({ dir: 'svc', ghsa: G1, package: 'tar', reason: 'oprava čeká na upstream, nepoužité v produkci', added: '2026-10-15', expires: '2026-11-10', ...extra });

  let r = evaluateAudit('svc', doc(vuln('tar', 'high')), [], today);
  check('high bez výjimky → červená', r.status === 'red' && r.findings[0]?.package === 'tar' && r.findings[0]?.advisory === G1, JSON.stringify(r));
  r = evaluateAudit('svc', doc(vuln('tar', 'critical')), [], today);
  check('critical bez výjimky → červená', r.status === 'red');
  r = evaluateAudit('svc', doc(vuln('tar', 'moderate'), vuln('x', 'low')), [], today);
  check('moderate a low nejsou blokující → zelená', r.status === 'ok');
  r = evaluateAudit('svc', doc(vuln('tar', 'high')), [allow()], today);
  check('platná výjimka na to samé GHSA (důvod + expirace do 30 dní) → zelená', r.status === 'ok' && r.allowed.length === 1, JSON.stringify(r));
  r = evaluateAudit('svc', doc(vuln('tar', 'high', G2)), [allow()], today);
  check('NOVÉ doporučení u už povoleného balíčku → červená (výjimka je podle GHSA, ne podle balíčku)', r.status === 'red' && r.findings[0]?.advisory === G2, JSON.stringify(r));
  r = evaluateAudit('svc', doc(vuln('tar', 'high')), [allow({ expires: '2026-10-19', added: '2026-10-01' })], today);
  check('vypršená výjimka → červená s poznámkou', r.status === 'red' && /vypršela/.test(r.notes.join()), JSON.stringify(r));
  r = evaluateAudit('svc', doc(vuln('tar', 'high')), [allow({ expires: '2026-12-31' })], today);
  check('výjimka delší než 30 dní → červená', r.status === 'red' && /30 dní/.test(r.notes.join()), JSON.stringify(r));
  r = evaluateAudit('svc', doc(vuln('tar', 'high')), [allow({ reason: '' })], today);
  check('výjimka bez důvodu → červená', r.status === 'red');
  r = evaluateAudit('app', doc(vuln('tar', 'high')), [allow()], today);
  check('výjimka platí jen pro svou složku', r.status === 'red');
  const chain = { ...doc(vuln('tar', 'high')), vulnerabilities: { tar: vuln('tar', 'high'), top: { name: 'top', severity: 'high', via: ['tar'] } } };
  r = evaluateAudit('svc', chain, [allow()], today);
  check('zděděná zranitelnost (via = jméno jiného balíčku) se nehlásí zvlášť', r.status === 'ok' && r.findings.length === 0, JSON.stringify(r));
  r = evaluateAudit('svc', { vulnerabilities: { orphan: { name: 'orphan', severity: 'high', via: ['nikde'] } } }, [], today);
  check('netransparentní řetěz (via na neexistující balíček) → nález pkg:<jméno>', r.status === 'red' && r.findings[0]?.advisory === 'pkg:orphan', JSON.stringify(r));
  r = evaluateAudit('svc', { error: { code: 'ENOTFOUND', summary: 'request to https://registry.npmjs.org failed' } }, [], today);
  check('chyba sítě → přeskočeno', r.status === 'skipped', JSON.stringify(r));
  r = evaluateAudit('svc', { error: { code: 'EAUDITNOLOCK', summary: 'chybí lockfile' } }, [], today);
  check('jiná chyba npm audit (ne síť) → neproběhlo, ne nález', r.status === 'skipped' && r.findings.length === 0);
  r = evaluateAudit('svc', null, [], today);
  check('nečitelný výstup → přeskočeno s poznámkou', r.status === 'skipped' && r.notes.length === 1);
  check('allowEntryProblems: platný zápis nemá problémy; chybné ghsa ano', allowEntryProblems(allow(), today).length === 0 && allowEntryProblems(allow({ ghsa: 'tar' }), today).length > 0);

  const ctx = (o) => decideStrictness({ hasBase: true, ahead: true, changedFiles: ['app/src/a.ts'], ...o });
  check('PR bez změny závislostí → nezávazný (žlutá)', ctx({}).strict === false);
  for (const f of ['svc/package.json', 'app/package-lock.json', 'mods/mail/package-lock.json', 'tools/.npmrc', '.npmrc', 'package.json']) {
    check(`PR mění ${f} → závazný (červená)`, ctx({ changedFiles: ['docs/a.md', f] }).strict === true);
  }
  check('master / žádný rozdíl → závazný', ctx({ ahead: false }).strict === true);
  check('chybí základ (origin/<výchozí větev>) → závazný (fail closed)', ctx({ hasBase: false }).strict === true);
  check('nejde zjistit změněné soubory → závazný (fail closed)', ctx({ changedFiles: null }).strict === true);
  check('AUDIT_STRICT=1 → závazný', ctx({ envStrict: true }).strict === true);

  const lock = (license) => JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/x': { version: '1.0.0', license } } });
  check('nová knihovna s neznámou licencí → upozornění', newLicences(lock('MITNC-1.0'), null)[0]?.group === 'unknown');
  check('stejná licence jako na základní větvi, nebo běžná → nic', newLicences(lock('MITNC-1.0'), `${lock('MITNC-1.0')}\n`).length === 0 && newLicences(lock('MIT'), null).length === 0);
  return results;
}

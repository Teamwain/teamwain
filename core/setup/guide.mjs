// core/setup/guide.mjs — texts of `teamwain setup`: the plan (`--plan`), the "what remains by hand" list and the user guide docs/instalace.md (T6a, issue #178).
// The repo's own docs/instalace.md is GENERATED from the same table (`genericGuide`); a test pins the equality, so the guide cannot drift from `accounts.mjs`.
import { ACCOUNTS, SERVER_ENTRY, accountsFor, kindLabel, localize, requiredNote } from './accounts.mjs';
import { QUESTIONS, initCommand } from './answers.mjs';
import { STEPS, stepPlanLines } from './steps/index.mjs';
import { STARTER_FILES, STARTER_HINTS } from '#core/init/starter.mjs';
import { LEGACY_LANGUAGE, t } from '#core/i18n/index.mjs';
import { stateOf } from '#core/init/fs-safe.mjs';
import { costMessageValues, estimateCost, macosRolesValue } from '#core/runners/cost-guard.mjs';
import { overviewMarkdown } from './overview.mjs';
import { startOf } from '#core/dispatch/ai-mode.mjs';

// T7d: texts for people come from `locales/<lang>/setup.json`; `lang` defaults to the legacy language (cs), so a caller without one gets today's output.
export const GUIDE_FILE = 'docs/instalace.md';
// T8j: the team guide. A project that carries its own `docs/tym.md` gets a relative link; any other project is pointed to the same file in the teamwain repository (no owner name in core/: coupling gate).
export const TEAM_DOC = 'docs/tym.md';

/** The "Team" section of the guide: `local` = the project has `docs/tym.md` (a relative link), else the link to the teamwain documentation. */
export function teamLines(lang = LEGACY_LANGUAGE, { local = false } = {}) {
  return [t('setup.guide.team.heading', {}, lang), '', t(local ? 'setup.guide.team.local' : 'setup.guide.team.remote', { file: TEAM_DOC }, lang), ''];
}

/** T69a: the one-line cost estimate of a PRIVATE repository; [] for a public / unknown one and for `run: server` (self-hosted). `config` = the existing configuration (its `runners` decide), else the default runners of a new project. */
export function costLines(a, isPrivate, lang = LEGACY_LANGUAGE, config = null) {
  if (a.run === 'server') return [];
  const est = estimateCost({ config: config ?? { adapters: { deploy: a.deploy } }, isPrivate });
  return est?.level === 'warn' ? [t('setup.plan.cost', costMessageValues(est, est.macosRoles.length ? t('doctor.runnersCost.macos', { roles: macosRolesValue(est) }, lang) : ''), lang)] : [];
}

/** What the wizard does, in order (nothing is executed by `--plan`). */
export function planLines(a, { github = false, lang = LEGACY_LANGUAGE, isPrivate = null, config = null } = {}) {
  const T = (k, v) => t(`setup.plan.${k}`, v, lang);
  const lines = [T('title', { repo: a.repo }), T('overview'), T(github ? 'repoCheckAuth' : 'repoCheck', { repo: a.repo }), T('files', { command: initCommand(a) }), T('guide', { file: GUIDE_FILE }), T('doctor')];
  if (!github) { lines.push(T('manualList'), T('noGithub')); return lines; }
  lines.push(T('github'), ...stepPlanLines({ answers: a, lang }, STEPS.filter((s) => s.id !== 'issue')).map((l) => `  ${l}`));
  lines.push(T('doctorOnline'), ...(a.trialIssue === 'ne' ? [] : [T('trialIssue')]), T('summary'));
  if (a.run === 'actions') lines.push(T('privateActions'));
  // T69a: one line with the estimate of the hosted minutes of the gate / control / deploy jobs (a new project: the default runners; only for a repository known to be private)
  lines.push(...costLines(a, isPrivate, lang, config));
  return lines;
}

/** Kinds of accounts from which a person stores a value (the others are only logins). */
const STORED_KINDS = Object.freeze(['key', 'token', 'mixed']);
/** Does an answer need a value a person stores (a channel, a deployment, a Dispatcher)? */
const storesValue = (a, lang) => a.run !== 'manual' || accountsFor(a, lang).some((e) => e.id !== SERVER_ENTRY && STORED_KINDS.includes(e.kind));

/** What the person still has to do by hand after the files are written. */
export function manualLines(a, lang = LEGACY_LANGUAGE) {
  const T = (k) => t(`setup.manual.${k}`, {}, lang);
  const m = [T('login'), T('secrets'), T('config')];
  const noAi = a.sessions === 'none' && !startOf(a.aiMode);
  if (noAi) m.splice(0, storesValue(a, lang) ? 0 : 2, `${t('setup.ci.human.noAi', {}, lang)} ${t('setup.ci.human.noAiConnect', {}, lang)}`); // T232 (#1504): the advice to log in and the one about secrets stay only when an answer stores a value (`gh secret set` needs the login)
  if (a.run === 'server') m.push(T('server'));
  if (a.run === 'actions') m.push(T('actions'));
  if (startOf(a.aiMode)) m.splice(0, m.length, t(`setup.startMode.human.${a.aiMode}`, {}, lang)); // T83b: no key to store and no value to replace; T213: and no login in a terminal (these ways are installed from an issue)
  else if (a.run === 'manual' && !noAi) m.push(T('manual')); // without an AI there is no session to start
  if (a.notify === 'webhook') m.push(T('webhook'));
  if (a.sessions === 'github-copilot') m.push(T('copilot'));
  if (a.sessions === 'codex') m.push(T('codex'));
  if (a.sessions === 'claude-routines') m.push(t('setup.manual.routines', { repo: a.repo }, lang));
  for (const e of accountsFor(a, lang)) if (e.manual) m.push(e.manual); // provider-specific steps live in the account data
  m.push(T('approvers'));
  return m;
}

const cell = (s) => String(s ?? '').replaceAll('|', '\\|');
function table(rows, lang) {
  const out = [t('setup.guide.table.header', {}, lang), '|---|---|---|---|---|---|'];
  for (const e of rows) out.push(`| ${cell(e.title)}${e.required ? ` ${t('setup.guide.table.required', {}, lang)}` : ''} | ${cell(e.what)} | ${e.url ? `<${e.url}>` : t('setup.account.byService', {}, lang)} | ${kindLabel(e.kind, lang)} | ${cell(typeof e.store === 'string' ? e.store : e.store.server)} | ${e.minutes} min |`);
  return out;
}
/** T6e: what `init` creates and what the project typically changes in it (the per-file hints live in STARTER_HINTS, one place). */
export function starterLines(lang = LEGACY_LANGUAGE) {
  return [t('setup.guide.starter.heading', {}, lang), '', t('setup.guide.starter.intro', {}, lang), '',
    t('setup.guide.starter.header', {}, lang), '|---|---|', ...STARTER_FILES.map((f) => `| \`${f.path}\` | ${STARTER_HINTS[f.key]} |`), ''];
}

const fenced = (cmds) => ['```bash', ...cmds, '```'];

/**
 * T213 (#1424): the accounts and the overview by the way that was chosen. In the ways without a key (`AI_START_MODES`) nothing runs the Dispatcher, so its server is left out; and unless another answer (a channel, a
 * deployment) really needs a value stored, the overview is the one of the checklist: no step "store the tokens", and no environment for a secret that does not exist. Any other way: as before.
 */
function chosenWay(a, lang) {
  const profile = { repo: a.repo, sessions: a.sessions, deploy: a.deploy, notify: a.notify, run: a.run, trialIssue: a.trialIssue, ...(a.aiMode ? { aiMode: a.aiMode } : {}) };
  if (!startOf(a.aiMode)) return { list: accountsFor(a, lang), overview: overviewMarkdown(profile, lang) };
  const list = accountsFor(a, lang).filter((e) => e.id !== SERVER_ENTRY);
  if (list.some((e) => STORED_KINDS.includes(e.kind))) return { list, overview: overviewMarkdown(profile, lang) };
  const environments = `- **${t('overview.item.step-environments.what', {}, lang)}**`;
  return { list, overview: overviewMarkdown({ ...profile, beginner: true }, lang).filter((l) => !l.startsWith(environments)) };
}

/** docs/instalace.md written INTO the new project: the answers, the accounts for them, the commands, what remains. */
export function projectGuide(a, lang = LEGACY_LANGUAGE, { root } = {}) {
  const G = (k, v) => t(`setup.guide.${k}`, v, lang);
  const { list, overview } = chosenWay(a, lang);
  const orOff = (v) => (v === 'none' ? G('off') : v); // T232: never the word `none`
  const out = [G('title'), '', G('summary', { repo: a.repo, sessions: `${startOf(a.aiMode)?.name ?? (a.sessions === 'none' ? t('setup.ci.noAiProvider', {}, lang) : a.sessions)}${a.agent ? ` (${a.agent})` : ''}`, run: a.run, deploy: orOff(a.deploy), notify: orOff(a.notify), build: orOff(a.build) }), '', G('generated', { note: requiredNote(lang) }), '', ...overview, G('accounts'), '', ...table(list, lang), ''];
  for (const e of list.filter((x) => x.commands)) out.push(G('commands', { title: e.title }), '', ...fenced(e.commands), '');
  if (!startOf(a.aiMode)) out.push(G('written'), '', ...fenced([initCommand(a)]), ''); // T83b: `teamwain init` has no option for these modes
  out.push(...starterLines(lang), G('manual'), '', ...manualLines(a, lang).map((l, i) => `${i + 1}. ${l}`), '', ...teamLines(lang, { local: root !== undefined && stateOf(root, TEAM_DOC) === 'file' }));
  return `${out.join('\n')}`;
}

const WHEN_NAMES = { sessions: 'práci dělá', agent: 'agent', run: 'spouštění', deploy: 'nasazení', notify: 'oznámení', format: 'formát', build: 'build' };
const whenText = (w) => (w ? Object.entries(w).map(([k, v]) => `${WHEN_NAMES[k]}: ${v.join(' / ')}`).join(', ') : 'vždy');

/** T9a: the answer keys with their choices, straight from `QUESTIONS` (the single source; INSTALL.md is checked against the same list by a test). */
export const answerKeys = () => QUESTIONS.map((q) => (q.choices ? `\`${q.key}\` (${q.choices.map((c) => `\`${c}\``).join(' | ')})` : `\`${q.key}\``)).join(', ');

/** T9c: the section "Cloud session / behind a proxy" of the generic guide (generated into docs/instalace.md; the English twin is in INSTALL.md). */
const proxyLines = () => [
  '', '## Cloudová session / za proxy', '',
  'Cloudová session agenta obvykle vede na GitHub přes proxy a omezený token. Průvodce s tím počítá, obchvaty (podstrčení `gh`) nejsou potřeba:', '',
  '- Přihlášení a repozitář se ověřují přes REST (`gh api user`, `gh api repos/<owner>/<repo>`: existuje + právo admin). GraphQL (`gh repo view`) ani `gh auth status` se nepoužívají.',
  '- Zvládne: soubory, štítky, draft PR a zkušební issue přes REST.',
  '- Co GitHub nebo proxy odmítne (HTTP 403, „not permitted through this proxy“), průvodce nezastaví: krok se uloží jako **ručně** s přesnou stránkou a nastavením v „Zbývá ručně“ (např. environment `teamwain-dispatch` jen pro výchozí větev: `https://github.com/<repo>/settings/environments/new`, ruleset `…/settings/rules`, Actions `…/settings/actions`), ostatní kroky pokračují a návratový kód zůstane 0. Souhrn rozlišuje `Hotovo / beze změny / přeskočeno / ručně / selhalo`; `selhalo` (kód 3) je jen skutečná chyba (HTTP 500, síť, špatná data).',
  '- Typicky zůstává ručně: environmenty, ruleset, Settings → Actions → Access a vydání tagu Teamwain (`docs/vydani.md`). Online doctor na konci ohlásí, že připnutý tag v repu Teamwain chybí.',
  '- Offline `teamwain doctor` existenci tagu ověřit neumí: vypíše info řádek, `teamwain doctor --online` ho ověří.',
];

/** T9e (#244): the section about a repository without package.json (generated into docs/instalace.md; the English twin is in INSTALL.md). */
const packageJsonLines = () => [
  '## Repozitář bez `package.json`', '',
  'CI Teamwain volá `npm ci --ignore-scripts` a `npm run build` / `check` / `check:full`. Prázdné repo nemá `package.json`, takže by hned po instalaci bylo červené. Proto:', '',
  '- Repo **bez** `package.json`: průvodce se zeptá (`packageJson`). Výchozí `create` založí minimální `package.json` (`private`, bez závislostí, skripty `build`, `check`, `check:full` jen vypíšou „no checks yet“ a skončí 0) **a** `package-lock.json`, takže `npm ci` zůstává (config se nemění, lockfile je deterministický). Oba soubory jdou do instalačního PR; nahraďte skripty svými příkazy.',
  '- Jiný jazyk / stack: `own` a čtyři příkazy (`installCommand`, `buildCommand`, `checkCommand`, `checkFullCommand`). Jdou do `teamwain.config.json` (`commands`) i do `deploy/local-checks.json`; příkazy se spouštějí bez shellu, takže bez uvozovek (složitější dejte do skriptu).',
  '- Repo **s** `package.json`: nikdy se nepřepíše. Chybí-li mu skript, který volají příkazy Teamwain, výpis `init` i „Co zbývá ručně“ ho jmenují (CI je červené, dokud ho nedoplníte).',
  '- Poslední řádek „Co zbývá ručně“ je jediné povinné kliknutí člověka: sloučit instalační PR (kapitán ještě neběží a mění se jím výchozí větev, takže ho nic nesloučí za vás).', '',
];

/** T67 (#616): the section about a repository that already has Teamwain or parts of it (generated into docs/instalace.md; the English twin is in INSTALL.md). */
const adoptDocLines = () => [
  '## Teamwain už v repu je / přidání AI později / převzetí projektu', '',
  '`teamwain setup` poznává stav cíle (`core/setup/detect.mjs`) a větví se:', '',
  '- **čistý repozitář** (nic z Teamwainu): `init` zapíše všechno, jako dosud.',
  '- **`installed`** (`teamwain.config.json` i `.teamwain/manifest.json`): typicky instalace bez AI (`sessions: none`), kde AI zapínáte později. Průvodce jen doplní, co chybí.',
  '- **`foreign`** (config, manifest nebo `teamwain.templates.json` bez dvojice, nebo soubory, které by `init` zapsal, např. vlastní `.claude/**` a workflowy): ruční nebo starší instalace, projekt s vlastním nastavením. Průvodce ji převezme.', '',
  'V obou případech platí: **nic existujícího se nepřepíše**, `--plan` výslovně vypíše stav a co by se doplnilo a opakované spuštění nic nemění (`Není co měnit`). Změny jdou jako obvykle do draft PR průvodce, nikdy do výchozí větve.', '',
  '- **Config:** doplní jen chybějící klíče (`adapters.sessions`, `adapterOptions.<sessions-…>`, `dispatch`, `adapters.notify` / `deploy` / `build`, boti session v `trust`, `files.*`). Existující jinou hodnotu nemění a vypíše ji jako `ponecháno: X (průvodce by dal Y)`; `none` u adaptéru se bere jako „nevybráno“. Stejně pro všechny poskytovatele AI (`claude-routines`, `codex`, `github-copilot`, `agent-cli`).',
  '- **Soubory:** chybějící založí a zapíše do manifestu. Existující soubor shodný s vyrenderovanou šablonou jen zapíše do manifestu (spravuje ho `sync`). **Liší-li se, nechá ho projektu**: manifest ho vede v seznamu `own`, `sync` ho nehlásí jako konflikt a `teamwain doctor` ho ukáže jen jako info.',
  '- **Převzetí vlastního souboru:** `teamwain sync --adopt <soubor>` ho přepíše šablonou a začne spravovat (jen na výslovný pokyn; změnu uvidíte v git diffu / PR). `sync --check --adopt <soubor>` ukáže, co by se změnilo.',
  '- **Datové soubory** (`deploy/*.json`, `REVIEW.md`): chybějící založí, existující nechá.',
  '- **Doctor:** soubory v seznamu `own` nehlídá (`secrets: inherit`, zbylé zástupné hodnoty), jen je vypíše; knihovní workflowy `teamwain-lib-*` také ne.', '',
];

/** T9h (#250): the section about the self-ticking checklist (generated into docs/instalace.md; the English twin is in INSTALL.md 6a). */
const setupCheckLines = () => [
  '## Checklist se odškrtává sám (`setup-check`)', '',
  '`teamwain setup` založí issue „Checklist instalace Teamwain“ (štítek `teamwain:setup`). Od T9h ho po instalaci udržuje workflow `.github/workflows/setup-check.yml` (volá `teamwain-lib-setup-check.yml`), takže se odškrtává i bez spuštění `teamwain doctor`.', '',
  '- **Kdy běží:** po každém pushi do výchozí větve, ručně (`workflow_dispatch`), při vytvoření / úpravě / smazání štítku repa (událost `label`) a jednou denně v noční úloze (`teamwain-nightly.yml`). Vždy jen z výchozí větve, žádný PR kód.',
  '- **Oprávnění:** jen `contents: read` a `issues: write`, token workflow (`GITHUB_TOKEN`), žádný secret navíc.',
  '- **Co ověří:** to, co token workflow vidí: štítky, `teamwain.config.json`, zkušební issue. Chybějící checklist založí.',
  '- **Co neověří:** environmenty, secrets, ruleset, admin práva, Routines (na to token workflow nestačí). Zůstanou ⚠️ „ověřte ručně“ s URL, **nikdy falešné ✅**; tyto položky se tokenem workflow ani nezkoušejí, aby 404 nevypadalo jako „chybí“.',
  '- **Ruční zaškrtnutí:** u položky, kterou stroj neověří (⚠️), workflow vaše zaškrtnutí zachová a zobrazí ho jako „potvrzeno ručně“ (☑️, počítá se do hotovo x/y). U položek, které ověřit umí, rozhoduje skutečný stav. Ručně spuštěný `teamwain doctor --online --checklist` checklist přepíše podle skutečného stavu (i ruční zaškrtnutí).',
  '- **Samo se vypne:** když je issue zavřené (zavře se samo, jakmile je vše hotovo, nebo ho zavřete vy), job skončí hned, nic nečte ani nepíše a issue znovu neotevře. Znovu zapnete otevřením issue.',
  '- **Selhání zápisu** (např. organizace omezila `issues: write`): job vypíše `::warning::` a skončí zeleně; denní červený běh by lidé brzy přestali číst.', '',
];

/** T10a (#251): the section about the installation without a terminal (generated into docs/instalace.md; the composite action is described in actions/README.md). */
const ciLines = () => [
  '## Instalace bez terminálu (`setup --ci`)', '',
  'Pro toho, kdo terminál nemá: odpovědi vyplní ve **formuláři issue** a průvodce poběží v GitHub Actions s tokenem workflow (`GITHUB_TOKEN`). Formulář generuje `issueFormYaml(lang)` přímo z otázek průvodce (`QUESTIONS`), takže se s nimi nerozejde; položky mají `id` = klíč otázky.', '',
  '```bash', 'teamwain setup --ci --from-issue <N> [--dir P]   # token z GH_TOKEN / GITHUB_TOKEN, repozitář z GITHUB_REPOSITORY', '```', '',
  'V Actions ho spouští složená akce `actions/setup-ci` (vstupy `issue-number`, `github-token`; výstup `summary`; job potřebuje `contents: write`, `issues: write`, `pull-requests: write` a checkout repa).', '',
  '- **Odpovědi:** tělo issue má tvar `### <název pole>` + hodnota. Pole se přiřadí k otázce podle názvu (česky i anglicky), nikdy se nehádá: neznámá sekce nebo hodnota mimo nabídku = chyba, instalace nic nezmění a chybu napíše do issue. Prázdné pole (`_No response_`) = výchozí hodnota otázky.',
  '- **Bez otázek:** `--yes` je implicitní, formulář nemá `repo` ani `owner` (berou se z repozitáře, ve kterém job běží).',
  '- **Nikdy nezapisuje do `.github/workflows/`:** token workflow to neumí a šablona repa workflowy už obsahuje. `init` proto běží v kopii bez workflowů a přenesou se jen ostatní soubory; pokus o zápis workflow je chyba s vysvětlením.',
  '- **Soubory:** přímo do výchozí větve jen tehdy, když na ní ještě není ruleset ani ochrana větve (nečitelný stav, nebo zamítnutý push = draft PR). Jinak draft PR, který sloučíte vy.',
  '- **Tajemství:** nečtou se ani nezapisují (ani seznam jmen). V checklistu jsou jen kroky „vložte token“ s URL.',
  '- **Co token nesmí** (environmenty, ruleset, Settings → Actions): krok je `ručně` s přesným odkazem, nikdy chyba.',
  '- **Konec:** komentář se souhrnem (🤖 průvodce / 🧠 AI / 👤 vy) a odkazem na checklist (T9g) se přidá do formulářového issue; issue se zavře, když žádný krok neselhal. Spustit instalaci smí jen autor issue s rolí OWNER / MEMBER / COLLABORATOR.', '',
];

/** The repo's own docs/instalace.md (generated; `tests` compare it with the file). */
export function genericGuide() {
  const rows = ACCOUNTS.map((raw) => { const e = localize(raw, 'cs'); return { ...e, title: `${e.title} (${whenText(e.when)})` }; });
  return [
    '# Instalace — `teamwain setup`', '',
    'Průvodce nainstaluje Teamwain do vašeho repozitáře: zeptá se na pár voleb, vypíše, jaké účty budete potřebovat, zapíše soubory (stejně jako `teamwain init`) a na konci spustí `teamwain doctor`. Pak (T6b) nastaví repozitář přes `gh` s vaším přihlášením: štítky, environmenty se schvalovateli, ruleset, tajemství, soubory jako **draft PR** (nikdy push do výchozí větve) a volitelně zkušební issue. Před každým zápisem se zeptá; opakované spuštění nic nemění a nic existujícího nepřepisuje ani nemaže.', '',
    '```bash', 'teamwain setup                         # interaktivně (otázky s výchozími hodnotami)', 'teamwain setup --plan --answers odpovedi.json   # jen vypíše kroky, na disku nic nezmění', 'teamwain setup --answers odpovedi.json  # bez ptaní (agenti, skripty); soubor JSON nebo přímo JSON', '```', '',
    'Odpovědi (`odpovedi.json`; klíče a hodnoty jsou přesně otázky průvodce, hlídá to test): ' + answerKeys() + '. Ano/ne jde napsat `ano`/`ne` i `yes`/`no`. `projectLanguage` je jazyk projektu, `language` je jazyk vrstvy Chat (jen při `chat` = ano), `approvers` jsou loginy nebo týmy `org/tým` oddělené čárkou, `collaborators` platí jen pro repo organizace. Co chybí, má výchozí hodnotu.', '',
    'Volby: `--skip-repo-check` vynechá ověření repozitáře (offline); `--no-github` jen zapíše soubory (jako T6a); `--yes` přeskočí potvrzování (nutné bez terminálu); `--secrets-stdin` přečte tajemství ze stdin jako řádky `JMÉNO=hodnota` (hodnota nikdy v příkazu). Vyžaduje přihlášené `gh` (ověřuje se čtením přes REST `gh api user`, ne `gh auth status`); bez přihlášení se nic nezapíše.',
    ...proxyLines(), '',
    ...packageJsonLines(),
    ...adoptDocLines(),
    ...starterLines('cs'),
    ...overviewMarkdown({ repo: '<owner>/<repo>', sessions: 'claude-routines', deploy: 'none', notify: 'none', run: 'actions', trialIssue: 'ano' }, 'cs'),
    ...setupCheckLines(),
    ...ciLines(),
    '## Jaké účty budete potřebovat', '', requiredNote('cs'), '', ...table(rows, 'cs'), '',
    ...teamLines('cs', { local: true }).map((l) => l.replace(`](${TEAM_DOC})`, `](${TEAM_DOC.split('/').at(-1)})`)), // this page itself is in docs/
    '## Bezpečnost', '', 'Hodnotu tajemství zadáte do skrytého vstupu (bez echa) nebo ji průvodce přečte ze stdin; předá ji `gh secret set <JMÉNO> --env <ENV>` přes stdin, nikdy v argumentech, logu ani v souboru. Přeskočit jde („nastavím později“). Existující tajemství se nepřepisuje.', '',
  ].join('\n');
}

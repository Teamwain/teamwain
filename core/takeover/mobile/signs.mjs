// core/takeover/mobile/signs.mjs: signs in the commands of a recipe: which phone is built, what is tried, who sets the build number (T95f1, #923). PURE, text only, nothing is run.
const BUILDS = Object.freeze({
  android: /\bflutter\s+build\s+(?:appbundle|aab|apk)\b|\bgradlew\b[^\n]{0,300}\b(?:assemble|bundle)|\bbuild_android_app\b|\bgradle\s*\(|\beas(?:-cli)?(?:@[\w.-]{1,40})?\s+build\b[^\n]{0,200}\b(?:android|all)\b|\bshorebird\s+release\b[^\n]{0,100}\b(?:android|aar)\b/,
  ios: /\bflutter\s+build\s+(?:ipa|ios)\b|\bxcodebuild\b|\bxcode-project["']?\s+build-ipa\b|\b(?:build_ios_app|build_app|gym)\b|\beas(?:-cli)?(?:@[\w.-]{1,40})?\s+build\b[^\n]{0,200}\b(?:ios|all)\b|\bshorebird\s+release\b[^\n]{0,100}\bios\b/,
});
/** Where the first build of each phone starts in the text; -1 = none. */
export const buildAt = (text) => ({ android: text.search(BUILDS.android), ios: text.search(BUILDS.ios) });

/** Options of a package manager before its command: `pnpm -C app deploy`. */
const FLAGS = String.raw`(?:(?:-C|-F|--dir|--cwd|--filter|--prefix)(?:=|[ \t]{1,5})[^\s;&|]{1,200}[ \t]{1,5}|-(?!(?:C|F|-dir|-cwd|-filter|-prefix)[\s=])[\w-]{1,40}(?:=[^\s;&|]{1,200})?[ \t]{1,5}){0,5}`;
/** Tests of the code. */
const UNIT = new RegExp(String.raw`\b(?:pnpm|yarn)[ \t]{1,5}${FLAGS}(?:run[ \t]{1,5})?test\b|${/\bflutter\s+test\b|\b(?:npm|pnpm|yarn|bun)(?:\s+run)?\s+test\b|\b(?:jest|vitest)\b|\bgradlew\b[^\n]{0,300}\btest|\bgradle\s*\([^)\n]{0,300}\btest|\bxcodebuild\b[^\n]{0,300}\btest\b|\b(?:run_tests|scan)\b|\bxcode-project["']?\s+run-tests\b/.source}`, 'i');
/** The finished app is really started on a (virtual) phone. */
const TRIAL = /\bintegration_test\b|\bflutter\s+drive\b|\bpatrol\s+test\b|\bmaestro\s+(?:test|cloud)\b|\bdetox\s+test\b|\bconnected\w{0,40}AndroidTest\b|\bfirebase\s+test\s+(?:android|ios)\s+run\b/;
/** Code generators and housekeeping: they send nothing and try nothing. */
const HARMLESS = /\bdart\s+run\s+(?:build_runner|flutter_launcher_icons|flutter_native_splash|intl_utils|slang|pigeon)\b|\bmelos\s+(?:bootstrap|bs|clean|get|analyze|format)\b/g;
/** Commands that only start another one. */
const WRAP = String.raw`(?:sudo|env|nohup|nice|time|command|exec|xargs|caffeinate|arch|retry|travis_retry|xvfb-run)(?:\s{1,5}-[\w=-]{1,40}){0,5}|timeout\s{1,5}(?:-[\w=-]{1,40}\s{1,5}){0,3}[\w.]{1,10}`;
const startAfter = (words, more = '') => String.raw`(?:^|${more}[;&|(${'`'}]|\b(?:${words}|${WRAP})\s|\s-l?c\s|\bcommand:\s|\bsh\(\s{0,20}\*?(?:%w)?\[)[ \t]{0,40}(?:\w{1,60}=[^\s;&|]{0,200}\s{1,20}){0,5}`; // where a command of a shell begins
const START = startAfter('then|do|else');
const START_OR_TEST = startAfter('then|do|else|if|elif|while|until', String.raw`(?:^|\s)[!{]\s|`);
/** Settings of the shell of the machine, not of the project. */
const PROFILE = String.raw`["']?(?:~|\$\{?HOME\}?)\/\.(?:bashrc|bash_profile|zshrc|zprofile|zshenv|profile)["']?(?:[\s;&|)]|$)`;
/** A script of the project itself: what it does is not in the recipe, so neither "there is no test" nor "the app goes nowhere" is certain. */
const OWN_SCRIPT = [
  /(?:^|[\s;&|"'`(])(?:(?:bash|sh|zsh|pwsh|powershell|node|python3?|ruby|perl|php|tsx|ts-node|deno\s+run)\s+(?:-(?!c\s|m\s+(?:pip|venv)\b|-?version\b|v\b)[\w-]{1,40}\s+){0,5}(?!-)(?:["']?[\w$./~]|<\()|dart\s+(?:run\s|[\w$./-]{1,200}\.dart\b)|(?:make|rake)\b|just\s|melos\b|fastlane\s)/,
  /\b(?:npm|pnpm|yarn|bun)\s+run\s|\b(?:npx|bunx|dlx|pnpm\s+exec)\s+(?!(?:--?\w+\s+)?(?:expo|cap|react-native|pod-install|jest|vitest|tsc|eslint)\b)[\w@-]/,
  // a script of the package, called without `run`; the words are commands of the manager itself
  new RegExp(String.raw`\byarn[ \t]{1,5}${FLAGS}(?!(?:install|add|test|lint|cache|config|global|set|why|dlx)\b|-)\w`),
  new RegExp(String.raw`\bpnpm[ \t]{1,5}${FLAGS}(?!(?:install|i|add|test|t|lint|config|dlx|exec|why|remove|rm|update|up|upgrade|import|rebuild|prune|root|bin|list|ls|outdated|audit|fetch|link|unlink|dedupe|setup|env|patch|licenses|store[ \t]{1,5}(?:path|prune|status|add))\b|-)\w`),
  /\|\s{0,20}(?:sudo\s+)?(?:bash|sh|zsh)\b/, // a downloaded script
  new RegExp(String.raw`${START}["']?(?:(?:task|turbo)(?:[ \t]{1,5}(?!--?(?:version|list|help)\b)[\w-]|[ \t]{0,5}(?:[;&|]|$))|nx[ \t]{1,5}(?!(?:test|lint|format|graph|reset|report|list)\b|-)\w)`, 'm'), // runners of tasks
  new RegExp(String.raw`${START}(?:eval|source|\.)\s+(?!${PROFILE})\S`, 'm'),
  new RegExp(String.raw`${START}["']?(?!\$\{?PLIST_?BUDDY\b)\$\{?\w{1,80}\}?["']?(?:[\s;&|),\]${'`'}]|$)`, 'm'), // the whole command is in a variable
  new RegExp(String.raw`${START_OR_TEST}["']?(?![^\s"']{0,300}\/(?:gradlew|flutter|dart|pod|adb|emulator|sdkmanager|avdmanager|PlistBuddy|plutil)["']?(?:\s|$))(?:[\w$.~{}-]{0,100}\/[\w$.~{}/-]{1,300}|[\w.-]{1,100}\.(?:sh|ps1|py|rb|m?js|dart))["']?(?:[\s;&|),\]${'`'}]|$)`, 'm'),
];
/** Words that are no command: a printed text, names of installed tools, a sum. One that runs something inside (`$(…)`, a backtick) stays. */
const NO_COMMAND = [
  [/\b(echo|printf)(?:[ \t]{1,20}(?:"(?:[^"\\\n`$]|\\.|\$(?!\()){0,1000}"|'[^'"\n]{0,1000}'|[^\s;&|"'`()<>]{1,200})){1,30}/g, '$1'],
  [/\b(brew|gem|apt|apt-get|pip3?|choco)[ \t]{1,20}(?:install|reinstall|upgrade|update)\b[^\n;&|`$()"']{0,1000}/g, '$1'],
  [/\b(npm)[ \t]{1,20}(?:install|i)\b[^\n;&|`$()"']{0,1000}|\b(corepack)[ \t]{1,20}(?:enable|prepare)\b[^\n;&|`$()"']{0,1000}/g, '$1$2'],
  [/\$?\(\([\w \t$+*/%(){}:-]{1,200}?\)\)/g, '0'],
];
const spoken = (text) => NO_COMMAND.reduce((t, [re, to]) => t.replace(re, to), text);
const runsOwn = (text) => { const rest = text.replace(HARMLESS, ''); return OWN_SCRIPT.some((re) => re.test(rest)); };
/** true / false, or null = a script of the project may do it. */
export function testsIn(text) {
  const none = runsOwn(spoken(text)) ? null : false;
  return { unit: UNIT.test(text) || none, trial: TRIAL.test(text) || none };
}

/** Stands for a step in another language than the shell: it is a script of the project like a file would be. */
const FOREIGN = './own-code';
/** The commands of the steps as one text: without notes, a command over more lines on one. */
export const commandsOf = (scripts) => scripts.map((s) => (/^\s*#!(?![^\n]*\b(?:ba|z|da)?sh\b)/.test(s) ? `${FOREIGN}\n${s}` : s)).join('\n').replace(/\\\n\s{0,200}/g, ' ').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');

/** The number is counted during the build (from the stores or by the counter of the service), so a number in the project files is older. */
const NUMBER_BY_SERVICE = /\bget-latest-[\w-]{0,60}build-number\b|\$\{?(?:PROJECT_|CM_)?BUILD_NUMBER\b|ENV(?:\.fetch\(|\[)["'][A-Z_]{0,20}BUILD_NUMBER["']|\b(?:latest_testflight_build_number|app_store_build_number|google_play_track_version_codes)\b/;
export const buildNumberIn = (text) => (NUMBER_BY_SERVICE.test(text) ? 'service' : 'unknown');

/** Commands that send the app somewhere on their own: where, is written in another file or in the command, so it is asked about. */
const SENDS = [
  /(?:^|[\s;&|"'`/])fastlane\s+\w|\bbundle\s+exec\s+(?:supply|pilot|deliver)\b|(?:^|[\s;&|"'`/])(?:supply|pilot|deliver)\s+(?:-|upload\b|distribute\b)/,
  /\beas(?:-cli)?(?:@[\w.-]{1,40})?\s+(?:submit|update)\b|--auto-submit\b|\bshorebird\s+(?:release|patch)\b/,
  /\bgoogle-play\s+(?:bundles|apks|tracks|releases|internal-app-sharing)\s+(?:publish|promote|set|create|upload)|\bapp-store-connect\s+(?:publish|submit|builds\s+submit|review-submission)/,
  /\bgradlew?\b[^\n]{0,300}[\s:"'](?:publish(?!ToMaven)|promote|appDistributionUpload|upload(?!Crashlytics|\w{0,40}(?:Symbol|Mapping|SourceMap)))/,
  /\btasks?:\s{0,20}\[?\s{0,20}["'][^"'\n]{0,200}(?:publish(?!ToMaven)|promote|appDistributionUpload)/, // the action `gradle` of fastlane
  /\bappdistribution:distribute\b|\bfirebase\s+appdistribution:|\baltool\b|\biTMSTransporter\b|\bxcodebuild\b[^\n]{0,300}-exportArchive\b|\bappcenter\s+distribute\b|\bgh\s+release\s+(?:create|upload)\b/,
  /\bcurl\b[^\n]{0,500}\s(?:-[fsSLvkigGNnlaj#\d]{0,10}[FT]|(?:--form|--form-string|--upload-file|--data-binary)\b)|\b(?:gsutil|aws\s+s3|gcloud\s+storage)\s[^\n]{0,100}\b(?:cp|mv|rsync|sync)\b|(?:^|[\s;&|"'(])(?:scp|sftp|rsync)\s/,
  /\b(?:deploy|publish|upload|distribute|submit)[\w-]{0,40}\.(?:sh|m?js|py|rb)\b|\brun\s+(?:deploy|publish|release)\b/,
];
/** Tasks of Gradle that stay in the build; any other one is a task of the project or of a plugin. */
const GRADLE_LOCAL = /^(?:assemble|bundle|build|clean|test|lint|check|connected|compile|process|generate|package|merge|dependenc|signingReport|tasks|help|version|properties|wrapper|ktlint|detekt|jacoco|spotless|publishToMavenLocal|upload(?:Crashlytics|\w{0,40}(?:Symbol|Mapping|SourceMap)))/;
const VALUE_NEXT = /^(?:-[xpbcI]|--(?:exclude-task|project-dir|build-file|settings-file|init-script|project-prop))$/;
function gradleApart(text) {
  const calls = [...text.matchAll(/\bgradlew["']?((?:\s+[^\s;&|)]{1,200}){1,30})/g), ...text.matchAll(/\btasks?:\s{0,20}\[?\s{0,20}["']([^"'\n]{1,300})["']/g)];
  return calls.some(([, args]) => {
    const words = args.trim().split(/\s+/).map((w) => w.replace(/["']/g, ''));
    return words.some((w, i) => /^[\w:$]/.test(w) && !/^\d?>/.test(w) && !VALUE_NEXT.test(words[i - 1] ?? '') && !(words[i - 1] ?? '').endsWith('>') && !GRADLE_LOCAL.test(w.split(':').at(-1)));
  });
}
/** Scripts of a package whose name says they only check the code. */
const CHECKS = new RegExp(String.raw`\b(?:(?:npm|bun)\s+run|(?:pnpm|yarn)[ \t]{1,5}${FLAGS}(?:run)?)\s{0,5}(?:test|lint|typecheck|type-check|tsc|format|analyze)(?![\w:-])`, 'g');
/** May the commands send the app somewhere? false = for all we know they do not; a script of the project = true, because nobody can tell from the recipe. */
export const maySend = (text) => { const rest = spoken(text).replace(CHECKS, 'true'); return SENDS.some((re) => re.test(rest)) || gradleApart(rest) || runsOwn(rest); };

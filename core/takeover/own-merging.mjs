// core/takeover/own-merging.mjs — T94k (#966): where the project merges or approves pull requests by itself. PURE. Such a file may hold rules of its own (a list of sensitive paths, who may merge), so it
// always counts as rules we did not understand, also when it reads a list we carry over: it may have more next to it. By reading only, every script counts, also one no workflow starts: a server or a person may start it.
// Reading cannot find everything (a program of somebody else, a command put together at run time); the report says so.
import { ownMergers } from '#core/doctor/checks-takeover.mjs';
import { mentions } from './references.mjs';

/** Files that can do something when they are started. */
export const SCRIPT = /\.(?:[cm]?[jt]sx?|sh|bash|zsh|fish|py|rb|pl|php|go|rs|java|kts?|groovy|gradle|ps1|psm1|cmd|bat|mk)$|(?:^|\/)(?:GNUm|[Mm])akefile$|(?:^|\/)(?:[Jj]ustfile|Dockerfile|Jenkinsfile|Rakefile|Dangerfile|Fastfile|Procfile|crontab)$/;
const RECIPE = /^\.github\/(?:workflows|actions)\/.+\.ya?ml$|(?:^|\/)action\.ya?ml$|^\.circleci\/.+\.ya?ml$|(?:^|\/)(?:\.gitlab-ci|\.?azure-pipelines|bitbucket-pipelines|[Tt]askfile)\.ya?ml$/;
const PACKAGE = /(?:^|\/)package\.json$/;
export const TEST = /(?:^|\/)(?:__tests__|tests?|spec)\/|[._-](?:test|spec)\.[^/]+$|(?:^|\/)test_[^/]+$/;

/** Signs of merging or approving, next to the ones of a workflow (`ownMergers`): a command with options, its words as a list, an address put together, a library, an action or a workflow of somebody else by its name. */
const MERGES = [
  /\bgh\s+(?:-\S+\s+(?:[^\s-]\S*\s+)?){0,3}pr\s+(?:-\S+\s+(?:[^\s-]\S*\s+)?){0,3}(?:merge|review\b.{0,200}\s(?:--approve|-a)\b)/, /['"`]pr['"`]\s*,\s*['"`]merge['"`]/, /['"`]pr['"`]\s*,\s*['"`]review['"`][^\]]{0,300}['"`](?:--approve|-a)['"`]/, /\b(?:gh\s+api|repos\/)[^\n]{0,200}\/merges\b/, /\bpulls\b.{0,120}\/merge\b/, /\bpulls\.merge\b/, /\b(?:pulls\.createReview|addPullRequestReview)\b[^]{0,500}?APPROVE/,
  /\b(?:enablePullRequestAutoMerge|mergePullRequest)\b/, /\bget_pull\b[^]{0,2000}?\.merge\(/, /\buses:\s*['"]?(?!actions\/)[^\s'"@]*(?:merge|approve)[^\s'"@]*@/i,
];
/** Without a pull request: the branches are put together and sent. */
const pushesMerge = (code) => ['merge', 'push'].every((word) => new RegExp(`\\bgit[\\s'\"\`,[(]+(?:-\\S+[\\s'\"\`,]+(?:[^\\s-]\\S*[\\s'\"\`,]+)?){0,3}${word}\\b`).test(code));
/** A comment closed in its line leaves the code after it. */
const withoutComments = (text) => text.replace(/^[ \t]*(?:\/\*|\*[ \t]).*?\*\//gm, '').replace(/^[ \t]*(?:#(?!!)|\/\/|\/\*|\*[ \t]).*$/gm, '').replace(/\\\r?\n/g, ' ');
function merges(path, text) {
  const body = withoutComments(text);
  return MERGES.some((re) => re.test(body)) || pushesMerge(body) || ownMergers({ workflows: { [path]: body }, manifest: null }).length > 0;
}

const commandsOf = (text) => { try { return Object.values(JSON.parse(text).scripts ?? {}).join('\n'); } catch { return ''; } };
/**
 * @param {{ files: string[], links?: string[], read: (path: string) => string | undefined }} o
 * @returns {{ merging: string[], unread: string[] }} `merging` = files that merge or approve, `unread` = the same ones and the automation that cannot be read
 */
export function ownMerging({ files, links = [], read }) {
  const code = new Map();
  const closed = [];
  const runs = []; // the texts of what GitHub and npm start
  for (const path of files) {
    const [recipe, pkg] = [RECIPE.test(path), PACKAGE.test(path)];
    const bare = !/[^/]\.[^/]*$/.test(path); // no extension: a script by its first line
    if (!recipe && !pkg && !bare && !SCRIPT.test(path)) continue;
    const text = read(path);
    if (text === undefined || text.includes('\0')) { closed.push(path); continue; }
    if (bare && !SCRIPT.test(path) && !text.startsWith('#!')) continue;
    code.set(path, pkg ? commandsOf(text) : text);
    if (recipe || pkg) runs.push([path, withoutComments(code.get(path))]);
  }
  const started = (path) => runs.some(([from, text]) => mentions(from, text, path));
  /** A test only talks about merging, unless the automation starts it. */
  const counts = (path) => !TEST.test(path) || started(path);
  const merging = [...code].filter(([path, text]) => merges(path, text) && counts(path)).map(([path]) => path);
  /** A link stands for a script, or for a folder something is started from. */
  const linked = (path) => /^\.github\/(?:workflows|actions)(?:\/|$)/.test(path) || (SCRIPT.test(path) && started(path)) || runs.some(([, text]) => text.split(/[\s'"`;|&()=]+/).some((word) => { const at = word.replace(/^\.\//, ''); return at.startsWith(`${path}/`) && SCRIPT.test(at); }));
  return { merging, unread: [...merging, ...closed.filter((path) => RECIPE.test(path) || started(path)), ...links.filter(linked)] };
}

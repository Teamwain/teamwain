// core/takeover/mobile/fastlane.mjs: what a `Fastfile` says (T95f1, #923). PURE. A Fastfile is code in Ruby: it is only read as text, by its lanes and the usual actions, and never run.
// Fastlane is a tool, not a service: who starts a lane is written elsewhere, so it is asked about. Options that are missing or computed stay unknown.
import { newBudget } from './budget.mjs';
import { trackOf } from './codemagic.mjs';
import { buildAt, buildNumberIn, maySend, testsIn } from './signs.mjs';
import { namesOf, safeId } from './words.mjs';
import { YAML_LIMITS } from './yaml-read.mjs';

const ACTION = /(?<![\w.:"'])(upload_to_testflight|testflight|pilot|upload_to_app_store|appstore|deliver|upload_to_play_store_internal_app_sharing|upload_to_play_store|supply|firebase_app_distribution)\b(?!["':=\w])/g;
const MAX_ARGS = 4000;
const MAX_LINE = 5000;
/** How deep lanes that call each other are followed. What is left out makes the recipe "not whole". */
const MAX_CALLS = 50;
/** Words that may start a line of a lane and send no app anywhere: Ruby itself and the usual actions. The commands inside `sh` are looked at apart. */
const LOCAL = new Set(`if unless else elsif end case when while until do begin rescue ensure raise return next break puts print require require_relative and or not true false nil
  UI ENV File Dir FileUtils JSON YAML Time Date DateTime Integer String sh system lane_context options desc is_ci skip_docs Dotenv load_json sleep format
  build_app build_ios_app build_android_app build_mac_app gym xcodebuild gradle clean_build_artifacts clear_derived_data xcclean cocoapods pod_install carthage spm bundle_install xcodes xcversion xcode_select ensure_xcode_version xcode_install
  match sync_code_signing cert sigh get_certificates get_provisioning_profile register_devices update_code_signing_settings update_project_provisioning automatic_code_signing setup_ci setup_jenkins setup_travis setup_circle_ci create_keychain unlock_keychain delete_keychain import_certificate
  run_tests scan swiftlint slather xcov capture_screenshots snapshot capture_android_screenshots screengrab frame_screenshots frameit app_store_connect_api_key api_key validate_play_store_json_key precheck check_app_store_metadata
  increment_build_number increment_version_number get_version_number get_build_number number_of_commits latest_testflight_build_number app_store_build_number google_play_track_version_codes google_play_track_release_names update_info_plist set_info_plist_value get_info_plist_value update_app_identifier
  git_commit git_add git_pull git_branch add_git_tag push_git_tags push_to_git_remote commit_version_bump ensure_git_status_clean ensure_git_branch ensure_no_debug_code reset_git_repo last_git_commit last_git_tag changelog_from_git_commits read_changelog
  update_fastlane ensure_bundle_exec install_plugins ensure_env_vars prompt produce create_app_online badge add_badge increment_version_code increment_version_name
  slack notification hipchat mailgun upload_symbols_to_crashlytics upload_symbols_to_sentry download_dsyms copy_artifacts zip backup_file restore_file default_platform fastlane_version fastlane_require opt_out_usage opt_out_crash_reporting dotenv
  upload_to_testflight testflight pilot upload_to_app_store appstore deliver upload_to_play_store_internal_app_sharing upload_to_play_store supply firebase_app_distribution`.split(/\s+/));
/** A line that starts with a call, also after `x = `. An option (`key: value`), an index or a method of a variable is none. */
const CALL = /^\s*(?:[\w@]{1,80}\s*\|{0,2}=\s*(?=\w{1,80}[ ]?\())?([A-Za-z_]\w{0,80})(?=\s*(?:\(|$)|\s+(?![=+*/<>|&?.-])\S|::|\.)/;
/** Words for the person who watches the run (`UI.success("make it")`): no command. A text that computes something more than a variable stays. */
const SPOKEN = /\b(?:UI\.\w{1,40}[!?]?|puts|desc)[ \t]{0,5}\(?[ \t]{0,5}(?:"(?:[^"\\\n#`]|\\.|#(?!\{)|#\{[\w@.:[\]]{0,80}\}){0,1000}"|'[^'\n]{0,1000}')/g;
/** May the lane send the app in a way that is not read here: by a command, a helper of the project or an action we do not know? */
function maySendApart(body) {
  if (/\b(?:sh|system|exec)[ (]\s*(?!["'(]|command:\s*["'])[\w@]/.test(body)) return true; // a command kept in a variable
  if (maySend(body.replace(SPOKEN, 'puts').replace(/\bsh\s+(?=["'])/g, 'sh('))) return true;
  const lines = body.split('\n').flatMap(commands);
  const known = new Set([...lines.join('\n').matchAll(/^[ \t]*([a-z_]\w{0,80})\s*\|{0,2}=[^=~]|\|(\w{1,80})\|/gm)].map((m) => m[1] ?? m[2])); // variables of the lane
  return lines.some((l) => { const name = CALL.exec(l)?.[1]; return name !== undefined && !LOCAL.has(name) && !known.has(name); });
}
const indentOf = (l) => l.length - l.trimStart().length;

/** Where a text in quotes that starts at `from` ends, or -1. A `#{…}` in it is code, which may hold quotes of its own. */
function textEnd(l, from) {
  for (let i = from + 1; i < l.length; i += 1) {
    if (l[i] === '\\') i += 1;
    else if (l[i] === l[from]) return i;
    else if (l[from] !== "'" && l.startsWith('#{', i)) {
      for (i += 2; i < l.length && l[i] !== '}'; i += 1) if (QUOTES.has(l[i]) && (i = textEnd(l, i)) < 0) return -1;
    }
  }
  return -1;
}
const QUOTES = new Set(['"', "'", '`']);
/** A line without the note at its end. When a text goes on below the line, the line stays as it is. */
function withoutNote(l) {
  for (let i = 0; i < l.length; i += 1) {
    if (QUOTES.has(l[i])) { i = textEnd(l, i); if (i < 0) return l; }
    else if (l[i] === '#' && l[i + 1] !== '{' && /[\s,()[\]{}"']/.test(l[i - 1] ?? ' ')) return l.slice(0, i);
  }
  return l;
}

/** `Dotenv.load("../.env")` only names files with settings: without this the path would look like a script that is run. */
const SETTINGS_FILES = /\b(Dotenv\.(?:over)?load!?)[ \t]{0,5}\([ \t]{0,5}(?:["'][\w./~-]{1,200}["'],?[ \t]{0,5}){1,10}\)/g;
/** Code without notes; a `#{…}` inside a text stays. */
function codeLines(text) {
  let block = false;
  return text.split(/\r?\n/).map((l) => {
    if (/^=begin\b/.test(l)) block = true;
    const out = block || /^\s*#/.test(l) ? '' : withoutNote(l).replace(SETTINGS_FILES, '$1');
    if (/^=end\b/.test(l)) block = false;
    return out;
  });
}

/** Commands of one line: split by `;`, not inside a text. */
function statements(l) {
  const out = [];
  let from = 0;
  for (let i = 0; i < l.length; i += 1) {
    if (QUOTES.has(l[i])) { i = textEnd(l, i); if (i < 0) break; }
    else if (l[i] === ';') { out.push(l.slice(from, i)); from = i + 1; }
  }
  return [...out, l.slice(from)].map((x) => x.trim()).filter(Boolean);
}
/** What `commands` looks at: a text, brackets, `x =` or `option:`, a condition, and what stands between two commands. */
const MARK = /["'`]|[()[\]]|(?:\|\||&&|(?<![=!<>]))=(?![=~>])|\w:(?=\s)|;|&&|\|\||(?<![\w:.@$])(?:if|unless|elsif|while|until|when)(?![\w:?!])/g;
/** Commands of one line: split by `;`, `&&` and `||`, not inside a text, brackets or a condition. The other value of `x = a || b` or `option: a || b` becomes `_ = b`: a bare name there is a value, not a command. */
function commands(l) {
  if (!/;|&&|\|\|/.test(l)) return [l];
  const out = [];
  let [from, open, value, condition] = [0, 0, false, false];
  let mark = '';
  const cut = (to) => out.push(mark + l.slice(from, to).trim());
  const marks = new RegExp(MARK);
  for (let m = marks.exec(l); m; m = marks.exec(l)) {
    const [x] = m;
    if (QUOTES.has(x)) { const end = textEnd(l, m.index); if (end < 0) break; marks.lastIndex = end + 1; }
    else if (x === '(' || x === '[') open += 1;
    else if (x === ')' || x === ']') open = Math.max(0, open - 1); // it may have been opened on a line above
    else if (x === ';') { cut(m.index); [from, open, value, condition, mark] = [marks.lastIndex, 0, false, false, '']; }
    else if (open > 0) continue;
    else if (x === '&&' || x === '||') { if (!condition) { cut(m.index); from = marks.lastIndex; mark = value && x === '||' ? '_ = ' : ''; } }
    else if (/[=:]$/.test(x)) value = true;
    else condition = true;
  }
  cut();
  return out;
}
const count = (l, c) => l.split(c).length - 1;
/** The block that starts on the first line of a lane: its code there and what closes it below (`end: null` = closed on the same line); null = no block we can read. */
function opening(rest) {
  const open = /^[^{"']{0,200}?(\bdo\b|\{)(?:\s*\|[^|]*\|)?/.exec(rest);
  if (!open) return null;
  const brace = open[1] === '{';
  const tail = rest.slice(open[0].length);
  const closed = brace && count(tail, '}') <= count(tail, '{') ? null : (brace ? /^(.*)\}\s*$/ : /^(.*)\bend\s*$/).exec(tail);
  return { body: statements(closed ? closed[1] : tail), end: closed ? null : brace ? /^\s*\}/ : /^\s*end\b/ };
}

/** `{ name, hidden, platform, line, body, odd }` of every lane (`odd` = its block cannot be read), the blocks around them (`around` = their kind, such as `before_all`), and the code outside of the lanes. A lane ends with the `end` (or `}`) under its first letter. */
function lanesOf(lines) {
  const lanes = [];
  const blocks = [];
  const outside = [];
  let platform = null;
  let lane = null;
  let unsure = false;
  lines.forEach((l, i) => {
    const start = /^\s*(private_lane|lane)[\s(]+:(\w+)/.exec(l) ?? (lane ? null : /^\s*(before_all|before_each|after_each|after_all)\b/.exec(l));
    if (lane && !start) {
      if (lane.around) outside.push(l);
      if (lane.end.test(l) && indentOf(l) === lane.indent) lane = null; else lane.body.push(l);
      return;
    }
    if (start) {
      const block = opening(l.slice(start[0].length));
      if (lane || !block) unsure = true;
      lane = { name: start[2], hidden: start[1] === 'private_lane', platform: platform?.name ?? null, line: i + 1, indent: indentOf(l), body: block?.body ?? [], end: block ? block.end : /^\s*end\b/, odd: !block, around: /_(?:all|each)$/.test(start[1]) ? start[1] : null };
      if (lane.around) { blocks.push(lane); outside.push(l); } else lanes.push(lane);
      if (!lane.end) lane = null;
      return;
    }
    const phone = /^\s*platform[\s(]+:(\w+)/.exec(l);
    if (phone) platform = { name: phone[1], indent: indentOf(l) };
    else if (platform && /^\s*end\b/.test(l) && indentOf(l) === platform.indent) platform = null;
    else outside.push(l);
  });
  return { lanes, blocks, outside: outside.join('\n'), unsure: unsure || lane !== null };
}

/** The options of an action: the text in its brackets, or the line and the lines after a comma. */
function argsAt(text, from) {
  const rest = text.slice(from, from + MAX_ARGS);
  if (!/^\s*\(/.test(rest)) return /^(?:[^\n]*,[ \t]*\n)*[^\n]*/.exec(rest)[0];
  if (!rest.includes(')')) return rest; // a file full of open brackets has to end quickly
  let open = 0;
  for (let i = 0; i < rest.length; i += 1) {
    if (rest[i] === '(') open += 1;
    if (rest[i] === ')' && (open -= 1) === 0) return rest.slice(0, i + 1);
  }
  return rest;
}

/** An option: its text without quotes, true / false, undefined = missing, null = computed. */
function option(args, name) {
  const m = new RegExp(`(?<![\\w])${name}:\\s{0,20}("[^"\\n]*"|'[^'\\n]*'|:?[\\w.]+[\\[(]?)`).exec(args);
  if (!m) return new RegExp(`(?<![\\w])${name}:`).test(args) ? null : undefined;
  if (/^["']/.test(m[1])) return m[1].includes('#{') ? null : m[1].slice(1, -1);
  return m[1] === 'true' ? true : m[1] === 'false' ? false : null;
}
const flag = (v) => (typeof v === 'boolean' ? v : null);

/** `asks` = the Deliverfile says whether the app is sent to review (true, false, null = not known). */
function deliveryOf(action, args, asks) {
  if (/testflight|pilot/.test(action)) {
    const review = option(args, 'distribute_external');
    return [{ platform: 'ios', to: 'testflight', draft: false, review: flag(review) }];
  }
  if (/app_store|appstore|deliver/.test(action)) {
    const review = option(args, 'submit_for_review');
    const release = option(args, 'auto_release_date') !== undefined ? true : flag(option(args, 'automatic_release'));
    return [{ platform: 'ios', to: 'app-store', draft: null, review: review === undefined ? asks : flag(review), release }];
  }
  if (action === 'firebase_app_distribution') return [{ platform: null, to: 'firebase', draft: false, review: null }];
  if (/internal_app_sharing/.test(action)) return [{ platform: 'android', to: 'link', draft: false, review: null }];
  if (option(args, 'validate_only') === true) return [];
  const draftIn = (name) => { const status = option(args, name); return typeof status === 'string' ? status === 'draft' : null; };
  const held = option(args, 'changes_not_sent_for_review') === true ? { held: true } : {};
  const target = (track, status) => ({ platform: 'android', to: trackOf(track), draft: draftIn(status), review: null, ...held });
  const promoted = option(args, 'track_promote_to'); // has a status of its own
  return [target(option(args, 'track'), 'release_status'), ...(promoted === undefined ? [] : [target(promoted, 'track_promote_release_status')])];
}

/** Where the code sends the app; the same call again says nothing new. */
function sentIn(body, asks) {
  const calls = new Map([...body.matchAll(ACTION)].map((m) => { const args = argsAt(body, m.index + m[0].length); return [`${m[1]}\n${args}`, [m[1], args]]; }));
  return [...calls.values()].flatMap(([action, args]) => deliveryOf(action, args, asks));
}

/** The code of a lane with the lanes it calls; `budget` { lanes, cut } is shared by all lanes, `cut` = something was left out. */
function wholeBody(lane, byName, budget, seen = new Set()) {
  if (seen.has(lane)) return '';
  if (seen.depth >= MAX_CALLS || budget.lanes <= 0) { budget.cut = true; return ''; }
  seen.add(lane);
  seen.depth = (seen.depth ?? 0) + 1;
  const out = lane.body.map((l) => {
    budget.lanes -= l.length + 1;
    const parts = commands(l).map((part) => {
      const name = /^\s*(?:_ = )?(\w+)\s*(?:\(|$)/.exec(part)?.[1];
      return [part, byName.get(`${lane.platform}/${name}`) ?? byName.get(`null/${name}`)]; // both phones often have a lane of the same name
    });
    // a line that calls no lane stays whole: the options of an action may go on below it
    return parts.some(([, called]) => called) ? parts.map(([part, called]) => (called ? wholeBody(called, byName, budget, seen) : part)).join('\n') : l;
  }).join('\n');
  seen.depth -= 1;
  return out;
}

/** @param {string} text the Fastfile @param {string} [deliverfile] text of the Deliverfile @returns the same shape as `readCodemagic`; null = too big, or with a line too long to be code */
export function readFastlane(text, deliverfile, budget = newBudget()) {
  if ([text, deliverfile ?? ''].some((x) => x.length > YAML_LIMITS.chars || x.split('\n').some((l) => l.length > MAX_LINE))) return null;
  const { lanes, blocks, outside, unsure } = lanesOf(codeLines(text));
  const byName = new Map(lanes.map((l) => [`${l.platform}/${l.name}`, l]));
  const setting = deliverfile === undefined ? null : /^[ \t]*submit_for_review[ \t(]+(true|false)\b/m.exec(codeLines(deliverfile).join('\n'));
  const asks = setting ? setting[1] === 'true' : null;
  let cut = false;
  const blocksFor = (platform) => blocks.filter((b) => b.platform === null || b.platform === platform);
  const firsts = new Map(); // what `before_all` tries, for each phone once
  const triedFirst = (platform) => {
    if (!firsts.has(platform)) firsts.set(platform, testsIn(blocksFor(platform).filter((b) => b.around === 'before_all').map((b) => wholeBody(b, byName, budget)).join('\n')));
    return firsts.get(platform);
  };
  const sending = new Map(); // may a block around the lanes send something, for each phone once; their conditions are not looked at
  const sendsAround = (platform) => {
    if (!sending.has(platform)) {
      sending.set(platform, blocksFor(platform).some((b) => {
        const body = wholeBody(b, byName, budget);
        return budget.cut || b.odd || sentIn(body, asks).length > 0 || maySendApart(body);
      }));
    }
    return sending.get(platform);
  };
  /** Another lane or the service may run the tests before this lane, so "none" is never certain. */
  const triesOf = (body, platform) => { const [own, first] = [testsIn(body), triedFirst(platform)]; return { unit: own.unit || first.unit || null, trial: own.trial || first.trial || null }; };
  const workflows = lanes.filter((l) => !l.hidden).map((lane) => {
    budget.cut = false;
    const body = wholeBody(lane, byName, budget);
    const deliveries = sentIn(body, asks)
      .map((d) => ({ ...d, platform: d.platform ?? (['android', 'ios'].includes(lane.platform) ? lane.platform : null) }));
    if (budget.cut || lane.odd || maySendApart(body) || sendsAround(lane.platform)) deliveries.push({ platform: null, to: 'unknown', draft: null, review: null });
    const tests = triesOf(body, lane.platform);
    cut ||= budget.cut;
    const at = buildAt(body);
    const has = (p) => lane.platform === p || at[p] >= 0 || deliveries.some((d) => d.platform === p);
    return {
      id: safeId(lane.name), name: safeId(lane.name), line: lane.line,
      trigger: { on: ['unknown'], tags: [], branches: [], condition: false },
      platforms: ['android', 'ios'].filter(has), deliveries,
      buildNumber: buildNumberIn(body), groups: [],
      variables: namesOf([...body.matchAll(/\bENV(?:\.fetch\(|\[)\s{0,5}["'](\w{1,80})["']/g)].map((m) => m[1])),
      unpinned: [], xcode: null, androidFirst: at.android >= 0 && at.ios > at.android, machine: 'unknown', tests,
    };
  });
  const elsewhere = /^[ \t]*import(?:_from_git)?\b/m.test(outside) || [...outside.matchAll(ACTION)].length > 0 || maySend(outside);
  const phones = new Set(workflows.flatMap((w) => w.platforms));
  // lanes of their own do not prove it: another lane or the service may run both in one build
  const separate = workflows.some((w) => w.platforms.length > 1) ? false : phones.size < 2 ? null : true;
  return { service: 'fastlane', separate, separateSure: separate !== true, workflows, incomplete: unsure || cut || elsewhere || lanes.length === 0 };
}

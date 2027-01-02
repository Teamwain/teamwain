// core/human/constants.mjs — the ONE place of the limits of the "human language" layer (T10g, issue #257).
/** Lines of the failed step shown to a person (the issue says 20). */
export const TAIL_LINES = 20;
/** A single log line is cut to this length (a minified bundle in a log must not flood a comment). */
export const MAX_LINE_CHARS = 300;
/** Longest name of a job / step / workflow that is put into markdown (names come from the run, i.e. from data we do not control). */
export const MAX_NAME_CHARS = 100;
/** The time estimate needs at least this many finished runs; fewer = no estimate (never invent a number). */
export const MIN_ESTIMATE_SAMPLES = 3;
/** The estimate is rounded UP to this many minutes (a precise "7 min" would promise more than the history knows). */
export const ESTIMATE_STEP_MINUTES = 5;
/** The single "Something went wrong" issue lists at most this many failing workflows (the rest is dropped, the oldest first). */
export const MAX_TRACKED_WORKFLOWS = 20;
/** Label of the help issues (issue form) and of the single failure issue. */
export const HELP_LABEL = 'teamwain:help';
export const FAILURE_LABEL = 'teamwain:failure';
/** Hidden markers: how a workflow finds its own comment / issue again (one comment, one issue, never a new one per run). */
export const HELP_MARKER = '<!-- teamwain-help v1 -->';
export const EXPLAIN_MARKER = '<!-- teamwain-explain-failure v1 -->';
/** Only the last MAX_LOG_CHARS characters of a job log are read (a log of megabytes must not be held, redacted and scanned whole). */
export const MAX_LOG_CHARS = 1_000_000;
/** T10h (#281): the free-text idea form -> role "zadavatel". The label of the idea issue and the hidden first lines of the role's comments (the Dispatcher reads only these, never the text). */
export const IDEA_LABEL = 'teamwain:idea';
/** The idea was turned into task issue(s): nothing more to start. */
export const IDEA_DONE_MARK = '<!-- teamwain-idea v1 done -->';
/** The idea was unclear: one question was asked; the role starts again only after a newer comment of a trusted author. */
export const IDEA_ASK_MARK = '<!-- teamwain-idea v1 ask -->';
/** T154: in a question of the hourly task = it stays and listens for the answer (templates/<lang>/routines/hodinova.md, STEP 3b). */
export const LISTENS_MARK = '<!-- teamwain-listens v1 -->';
/** Hidden line in every task made from an idea (`<!-- teamwain-idea-source: #N -->`): a second run finds the tasks that already exist and never creates them twice. */
export const IDEA_SOURCE_PREFIX = '<!-- teamwain-idea-source: #';
/** Hidden line in the one task that builds the whole first version of a new app in steps (Zadavatel): one change, one approval, and a longer time budget. */
export const FIRST_VERSION_MARK = '<!-- teamwain-first-version v1 -->';
/** Minutes the header of that task may ask for; other tasks keep the limits of work-queue.json. */
export const FIRST_VERSION_BUDGET_MINUTES = 180;
/** T19a (#391): the issue waits for answers of the person (the Zadavatel asked, or the Implementer stopped with a question). The Dispatcher never starts an Implementer on it. */
export const WAITING_LABEL = 'teamwain:ceka-na-info';
/** T14k (#325): the role "poradce" (advisor) in the repository. Label of the issue where the advisor conversation ends with a result block, and the hidden first lines of the role's comments. */
export const ADVISOR_LABEL = 'teamwain:poradce';
/** The profile change was opened as a draft PR: nothing more to start. */
export const ADVISOR_DONE_MARK = '<!-- teamwain-poradce v1 done -->';
/** The result block could not be used: one comment lists why; the role starts again only after a newer comment of a trusted author. */
export const ADVISOR_ASK_MARK = '<!-- teamwain-poradce v1 ask -->';
/** T14n (#357): hidden first line of the idea issue the installation writes from the advisor's `firstWin` (core/template/advisor.mjs). With the bot author below it lets the Zadavatel take the first task. */
export const FIRST_WIN_MARK = '<!-- teamwain-first-win v1 -->';
/** T14n (#357): the login of the bot of an installation (the GITHUB_TOKEN of the setup job writes the first-task issue as this account). Never an actor; read from the API author, not from a text. */
export const INSTALL_BOT_LOGIN = 'github-actions[bot]';
/** T19a2 (#397): an answer of the person that is only "use the defaults" is at most this long (a longer text is a real answer and is read by the role, never matched as a command). */
export const USE_DEFAULTS_MAX_CHARS = 200;

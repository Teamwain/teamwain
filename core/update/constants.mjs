// core/update/constants.mjs - the ONE place of the names and limits of the self-update (T12c, issue #267).
/** Repository whose releases the projects pin (the `uses: <owner>/teamwain/...@vX.Y.Z` lines of the installed workflows). The public repository of the company (T28f, #470). */
export const UPSTREAM_REPO = 'teamwain/teamwain';
/** Public API address of the latest release; asked WITHOUT any token (a public repository needs none). */
export const LATEST_RELEASE_URL = `https://api.github.com/repos/${UPSTREAM_REPO}/releases/latest`;
/** Label of the single "new version" issue. */
export const UPDATE_LABEL = 'teamwain:update';
/** Hidden marker (+ the version the issue is about): how the workflow finds its own issue again - one issue, never a new one per run. */
export const UPDATE_MARKER = '<!-- teamwain-update v1';
/** Optional token (a PAT or a GitHub App token) that may change `.github/workflows/`; its absence is the normal case (issue instead of PR). */
export const UPDATE_TOKEN_ENV = 'TEAMWAIN_UPDATE_TOKEN';
/** Heading of the section every release must carry (docs/vydani.md): the text for people, not developers. Both languages are accepted. */
export const USER_SECTION_HEADINGS = ['Pro uživatele', 'For users'];
/** The section is cut to this many characters (a release note must not flood an issue). */
export const MAX_SECTION_CHARS = 3000;
/** At most this many workflow files are listed in the issue / changed in the PR (an installation has well under 60). */
export const MAX_FILES = 80;
/** Branch of the update pull request (one per version). */
export const updateBranch = (tag) => `teamwain/update-${tag}`;
/** Color of the label (created on first use). */
export const UPDATE_LABEL_COLOR = '1d76db';
/** T24a (#565): public API addresses to resolve the COMMIT of a release tag (for projects that pin teamwain to a SHA); asked without any token. */
export const tagRefUrl = (tag) => `https://api.github.com/repos/${UPSTREAM_REPO}/git/ref/tags/${encodeURIComponent(tag)}`;
export const tagObjectUrl = (sha) => `https://api.github.com/repos/${UPSTREAM_REPO}/git/tags/${encodeURIComponent(sha)}`;
/** The tags of the public repo, to know which commits are OLDER releases; a generous limit of pages (one release = one or two tags). */
export const TAG_PAGE_SIZE = 100;
export const TAG_PAGES = 5;
export const tagListUrl = (page) => `https://api.github.com/repos/${UPSTREAM_REPO}/tags?per_page=${TAG_PAGE_SIZE}&page=${page}`;

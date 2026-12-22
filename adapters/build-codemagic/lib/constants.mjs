// build-codemagic: constants (one source). What is VERIFIED against the official Codemagic docs (10. 12. 2026) and what is not: docs/rozhodnuti/T5e-build-codemagic.md.
export const OPTIONS_KEY = 'build-codemagic';
/** VERIFIED (docs.codemagic.io/rest-api/builds): `POST /api/v3/apps/{app_id}/builds` (body: `workflow_id`, exactly one of `branch` | `tag`, optional labels), `GET /api/v3/builds/{build_id}`, header `x-auth-token`. */
export const API_HOST = 'codemagic.io';
export const API_BASE = `https://${API_HOST}/api/v3`;
export const START_PATH = (appId) => `/apps/${appId}/builds`;
export const STATUS_PATH = (id) => `/builds/${id}`;
/** Path documented (docs.codemagic.io/rest-api/builds: "Get the actions (steps) of a build"); its response shape is UNVERIFIED. */
export const ACTIONS_PATH = (id) => `/builds/${id}/actions`;
export const AUTH_HEADER = 'x-auth-token';
export const DEFAULT_TOKEN_ENV = 'CODEMAGIC_API_TOKEN';
/** Shapes: the NAME of a variable; ids as written into the URL path (no slash, no dot-dot); a workflow name from the config; a ref; a label. */
export const ENV_NAME_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
export const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const WORKFLOW_ID_RE = /^[A-Za-z0-9_.-]{1,64}$/;
export const WORKFLOW_NAME_RE = /^[a-z][a-z0-9-]{0,39}$/;
export const REF_RE = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/;
export const LABEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
export const MAX_LABELS = 10;
export const MAX_WORKFLOWS = 20;
/** The placeholder `teamwain init --build` writes (`SET-...`): doctor and the adapter refuse it. */
export const PLACEHOLDER_RE = /^SET[-_]/;
/** One attempt, no retry: a repeated POST could start a second build. 15 s is a conservative choice (UNVERIFIED, no documented limit). */
export const TIMEOUT_MS = 15000;
export const MAX_BODY_CHARS = 1_000_000;
/** UNVERIFIED: the docs list neither the response fields nor the status values. Both are read tolerantly; an unknown value is `unknown`, never a guess. */
export const ID_FIELDS = ['buildId', 'build_id', 'id', '_id'];
export const STATUS_FIELDS = ['status', 'state'];
export const STATE_BY_STATUS = {
  queued: 'queued', preparing: 'queued', fetching: 'building', building: 'building', testing: 'building', publishing: 'building', finishing: 'building', running: 'building',
  finished: 'finished', success: 'finished', failed: 'failed', failure: 'failed', timeout: 'failed', timed_out: 'failed', timedout: 'failed', canceled: 'canceled', cancelled: 'canceled', skipped: 'canceled',
};
/** Statuses that mean the build ran out of time (a subset of the `failed` state; surfaced as `reason: 'timeout'`). UNVERIFIED value names. */
export const TIMEOUT_STATUSES = ['timeout', 'timed_out', 'timedout'];
/** UNVERIFIED /actions shape: an array, or an object holding one under one of these keys; each item has a name and a status under these keys. Read tolerantly. */
export const ACTION_LIST_KEYS = ['actions', 'steps', 'data', 'items'];
export const ACTION_NAME_FIELDS = ['name', 'title', 'step'];
export const ACTION_STATUS_FIELDS = ['status', 'state', 'result'];
/** Statuses of an action that did NOT succeed; the first such action in order is the step the build ended on. */
export const ACTION_OK_STATUSES = ['success', 'successful', 'finished', 'done', 'passed', 'skipped', 'queued', 'pending', 'notstarted', 'not_started'];
export const MAX_STEP_NAME = 120;

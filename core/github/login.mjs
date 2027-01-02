// core/github/login.mjs - T114 (#1167): the one place that knows what the name of an account on GitHub looks like. Letters, digits and hyphens; an account a company runs for its people (Enterprise Managed Users)
// has the short name of the company behind one underscore (`jana_acme`). Nothing else is taken from GitHub into a path, a mark or a message.
const NAME = '[A-Za-z0-9][A-Za-z0-9-]*(?:_[A-Za-z0-9]+)?';
const LOGIN = new RegExp(`^(?=.{1,39}$)${NAME}$`), BOT = /^[A-Za-z0-9][A-Za-z0-9-]{0,38}\[bot\]$/;

/** The name of a person or of a company. */
export const isLogin = (v) => typeof v === 'string' && LOGIN.test(v);
/** The same, or the name of an app: `dependabot[bot]`. */
export const isLoginOrBot = (v) => isLogin(v) || (typeof v === 'string' && BOT.test(v));

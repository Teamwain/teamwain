// core/addons/catalog.mjs — the ONE list of add-ons as DATA (T87a, issue #810; design: comments of issue #782).
// An add-on is an extra a project switches on; the product stays one, there are no editions. Own servers (#787) are deliberately NOT here.
// `tier` is information only: there is no licence, ticket or payment check yet (that comes with the first paying customer).
// Texts for people are NOT here: `locales/<lang>/addons.json`, keys `<id>.title` (name) and `<id>.off` (what happens when switched off).

/** Which plan includes it: `team` (and higher), `enterprise` only, or `extra` = paid on top. */
export const ADDON_TIERS = Object.freeze(['team', 'enterprise', 'extra']);

/** `pripravuje-se` = not built yet, cannot be switched on; `zkouska` = trial; `hotovo` = ready. */
export const PLANNED = 'pripravuje-se';
export const ADDON_STATES = Object.freeze([PLANNED, 'zkouska', 'hotovo']);

const addon = (id, tier, state = PLANNED) => Object.freeze({ id, tier, state, titleKey: `addons.${id}.title`, offKey: `addons.${id}.off` });

export const ADDONS = Object.freeze([
  addon('second-ai-review', 'team'),        // #460
  addon('multi-project-queue', 'team'),     // #490
  addon('answer-quality', 'team'),          // #434
  addon('subscription-usage', 'team'),      // #571
  addon('app-links', 'team'),               // #683
  addon('google-cloud-signin', 'enterprise'), // #516
  addon('github-enterprise', 'enterprise'), // #514
  addon('store-publishing', 'extra'),       // #488
  addon('other-git', 'extra'),              // #514
]);

/** The add-on of an ID, or null. */
export const findAddon = (id, addons = ADDONS) => addons.find((a) => a.id === id) ?? null;

// worker/src/version.mjs — T88n (#1061): GET /api/version says what this Worker was built from. The deploy fills BUILD_* (scripts/wizard/public-check.mjs); in git they are placeholders.
const matching = (value, shape) => (shape.test(value ?? '') ? value : null);

/** Exactly these three fields. A value of another shape (a placeholder, a setting pasted by mistake) is never repeated; `public` is true only for exactly `true`. */
export const buildInfo = (env) => ({
  version: matching(env.BUILD_VERSION, /^\d{1,5}\.\d{1,5}\.\d{1,5}$/),
  commit: matching(env.BUILD_COMMIT, /^[0-9a-f]{40}$/),
  public: env.BUILD_PUBLIC === 'true',
});

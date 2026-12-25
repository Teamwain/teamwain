// Default sessions adapter: no agent sessions can be started (fail closed, no network).
import { redactSecrets } from '#core/adapters/redact.mjs';

export const NO_SESSIONS = 'no sessions adapter';

export default {
  kind: 'sessions',
  name: 'none',
  async fire() {
    return { fired: false, error: NO_SESSIONS };
  },
  redact: redactSecrets, // the contract wants every adapter's redact to remove credentials
};

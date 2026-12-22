// Default build adapter: no build is started (T5e). The behaviour of every project without `adapters.build` stays as it was. No network, no environment.
import { redactSecrets } from '#core/adapters/redact.mjs';

export const BUILD_OFF = 'vypnuto';

export default {
  kind: 'build',
  name: 'none',
  async start() {
    return { started: false, outcome: BUILD_OFF };
  },
  async status() {
    return { state: 'unknown' };
  },
  redact: redactSecrets, // the contract wants every adapter's redact to remove credentials
};

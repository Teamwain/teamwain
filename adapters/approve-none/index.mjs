// Default approve adapter: no approval channel exists, so nothing is ever approved (fail closed).
export const NO_CHANNEL = 'no approval channel configured (adapters.approve = none) - nothing was approved';

const adapter = {
  kind: 'approve',
  name: 'none',
  async request({ level, subject }) {
    return { state: 'denied', message: `level ${level} "${subject}": ${NO_CHANNEL}` };
  },
  async verify({ level, subject }) {
    return { ok: false, code: 1, message: `level ${level} "${subject}": ${NO_CHANNEL}` };
  },
  /** No channel: the request cannot be delivered, so the core leaves it UNSENT (nothing is approved). */
  async deliver() {
    return { sent: false, error: 'no approval channel' };
  },
  parseResponse() {
    return null;
  },
  denialMessage(code, level, subject, detail = '') {
    return `denied (code ${code}) level ${level} "${subject}": ${NO_CHANNEL}${detail ? ` (${detail})` : ''}`;
  },
};

export default adapter;

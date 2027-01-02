// Default notify adapter: prints to stdout after redaction.
import { redactSecrets } from '#core/adapters/redact.mjs';

export function createConsoleNotify(write = (line) => console.log(line)) {
  return {
    kind: 'notify',
    name: 'console',
    redact: redactSecrets,
    async send({ level, text, links = [] }) {
      const tail = links.length ? ` ${links.join(' ')}` : '';
      write(redactSecrets(`[${level}] ${text}${tail}`));
      return { sent: true };
    },
  };
}

export default createConsoleNotify();

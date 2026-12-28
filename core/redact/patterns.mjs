// core/redact/patterns.mjs — the token shapes of the secret scan without Node modules (T73d): core/security/secrets.mjs needs node:crypto, a browser has none.
// A mirror, not a second source: change core/security/secrets.mjs first; core/redact/__tests__/browser.test.mjs fails when the two differ.
export const PATTERNS = Object.freeze([
  { type: 'anthropic', re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { type: 'openai', re: /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}/g },
  { type: 'google-api', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { type: 'google-access', re: /\bya29\.[\w.-]{60,}/g },
  { type: 'private-key', re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY(?: BLOCK)?-----/g },
  { type: 'service-account', re: /"private_key"\s*:\s*"(?!\s*"|\.\.\.|<|\$\{|YOUR)[^"]{40,}/g },
  { type: 'github', re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/g },
  { type: 'resend', re: /\bre_(?:[A-Za-z0-9]{6,}_[A-Za-z0-9]{16,}|[A-Za-z0-9]{32,})\b/g },
  { type: 'chat-bot-token', re: /\b\d{8,10}:AA[\w-]{30,}/g },
  { type: 'slack', re: /\bxox[bap]-[A-Za-z0-9-]{10,}/g },
  { type: 'aws', re: /\bAKIA[0-9A-Z]{16}\b/g },
  { type: 'meta', re: /\bEAA[A-Za-z0-9]{50,}/g },
  { type: 'stripe', re: /\b(?:[sr]k_(?:live|test)|whsec)_[A-Za-z0-9]{16,}/g },
  { type: 'cloudflare', re: /\bcf(?:ut|at|k)_[A-Za-z0-9]{36,}/g },
  { type: 'cloudflare', re: /\bCLOUDFLARE_(?:API_)?(?:KEY|TOKEN)\s*[=:]\s*["']?[A-Za-z0-9_-]{37,40}\b/g },
  { type: 'supabase-secret', re: /\bsb_secret_[A-Za-z0-9_-]{20,}/g },
  { type: 'supabase-token', re: /\bsbp_[0-9a-f]{40,}\b/g },
  { type: 'supabase-service-role', re: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
]);

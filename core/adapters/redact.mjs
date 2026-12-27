// Shared secret redaction for adapters (kept as the import path of the adapters). The implementation is core/redact/index.mjs (T24e, #569): ONE module,
// so a notify / sessions / build adapter hides exactly the shapes the secret scan finds. Every notify adapter must apply it before anything leaves the process.
export { REDACTED, REDACTION_PROBE, redactSecrets } from '#core/redact/index.mjs';

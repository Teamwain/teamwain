#!/usr/bin/env node
// deploy/start/headers.mjs — T61: writes `_headers` (security headers of the wizard site on its own domain) into a staged site.
//   WIZARD_BACKEND_URL=https://api.teamwain.app node scripts/wizard/stage.mjs _site/start && node deploy/start/headers.mjs _site/start
// The CSP is NOT a copy: it comes from wizardCsp() of scripts/wizard/stage.mjs, with the backend origin of the staged config.json.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { backendOrigin, wizardCsp } from '../../scripts/wizard/stage.mjs';

/** The one place of the domain (deploy/start/wrangler.toml has it as a route; a test compares). */
export const START_DOMAIN = 'start.teamwain.app';

/** @param {string} backendUrl `backendUrl` of the staged config.json @returns {string} content of `_headers` */
export function headersFor(backendUrl) {
  const lines = [
    `Content-Security-Policy: ${wizardCsp(backendOrigin(backendUrl))}; frame-ancestors 'none'`,
    'Strict-Transport-Security: max-age=31536000; includeSubDomains',
    'X-Content-Type-Options: nosniff',
    'Referrer-Policy: no-referrer',
    'X-Frame-Options: DENY',
  ];
  return `/*\n${lines.map((l) => `  ${l}`).join('\n')}\n`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  if (!dir) { console.error('usage: node deploy/start/headers.mjs <staged-site-dir>'); process.exit(2); }
  const { backendUrl } = JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'));
  writeFileSync(join(dir, '_headers'), headersFor(backendUrl));
  console.log(`_headers written to ${resolve(dir)} for ${START_DOMAIN}`);
}

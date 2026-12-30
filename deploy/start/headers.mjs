#!/usr/bin/env node
// deploy/start/headers.mjs — T61: writes `_headers` (security headers of the wizard site on its own domain) into a staged site.
//   WIZARD_BACKEND_URL=https://api.teamwain.app node scripts/wizard/stage.mjs _site/start && node deploy/start/headers.mjs _site/start
// The CSP is NOT a copy: it comes from wizardCsp() of scripts/wizard/stage.mjs, with the backend origin of the staged config.json.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FILE_PAGES, fileCsp } from '../../scripts/wizard/file-page.mjs';
import { backendOrigin, wizardCsp } from '../../scripts/wizard/stage.mjs';

/** The one place of the domain (deploy/start/wrangler.toml has it as a route; a test compares). */
export const START_DOMAIN = 'start.teamwain.app';

/**
 * The page for a file (T73e; one for each language, T89g) is shown in a frame of the wizard, so it alone may be framed, and only by our own pages. Every rule that fits an address adds its headers,
 * two policies would both hold; `!` takes the general one away first. Cloudflare serves the page also without `.html` and redirects there.
 */
const fileRules = () => Object.entries(FILE_PAGES).map(([page, lang]) => [page, fileCsp(lang)]).flatMap(([page, csp]) => [`/${page}`, `/${page.replace(/\.html$/, '')}`].map((path) => [
  path, '  ! Content-Security-Policy', '  ! X-Frame-Options', `  Content-Security-Policy: ${csp}; frame-ancestors 'self'`, '  X-Frame-Options: SAMEORIGIN', '',
].join('\n'))).join('');

/** @param {string} backendUrl `backendUrl` of the staged config.json @returns {string} content of `_headers` */
export function headersFor(backendUrl) {
  const lines = [
    `Content-Security-Policy: ${wizardCsp(backendOrigin(backendUrl))}; frame-ancestors 'none'`,
    'Strict-Transport-Security: max-age=31536000; includeSubDomains',
    'X-Content-Type-Options: nosniff',
    'Referrer-Policy: no-referrer',
    'X-Frame-Options: DENY',
  ];
  return `/*\n${lines.map((l) => `  ${l}`).join('\n')}\n${fileRules()}`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2];
  if (!dir) { console.error('usage: node deploy/start/headers.mjs <staged-site-dir>'); process.exit(2); }
  const { backendUrl } = JSON.parse(readFileSync(join(dir, 'config.json'), 'utf8'));
  writeFileSync(join(dir, '_headers'), headersFor(backendUrl));
  console.log(`_headers written to ${resolve(dir)} for ${START_DOMAIN}`);
}

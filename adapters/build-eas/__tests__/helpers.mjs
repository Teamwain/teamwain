// Test helper: a FAKE `eas` executable (a node script in a temp dir). No network, no real EAS. It appends argv + whether the token variable arrived to `calls.jsonl`
// and answers from `scenario.json` ({ stdout, stderr, code }) that sits next to it. The token below is a fake value built at run time.
import { chmodSync, mkdtempSync, readFileSync, realpathSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const TOKEN = `ex${'q'.repeat(30)}`;
export const OPTS = { tokenEnv: 'EAS_TEST_TOKEN', projectId: 'proj-123', profile: 'preview', profiles: { store: 'production' }, platform: 'android' };
export const config = (o = OPTS) => ({ adapters: { deploy: 'none', approve: 'none', notify: 'console', build: 'eas' }, adapterOptions: { 'build-eas': o } });
export const env = (extra = {}) => ({ PATH: process.env.PATH, HOME: process.env.HOME, EAS_TEST_TOKEN: TOKEN, UNRELATED_SECRET: 'must-not-reach-the-cli', ...extra });

const SCRIPT = `#!${process.execPath}
const fs = require('node:fs'); const path = require('node:path');
const dir = __dirname;
const sc = JSON.parse(fs.readFileSync(path.join(dir, 'scenario.json'), 'utf8'));
fs.appendFileSync(path.join(dir, 'calls.jsonl'), JSON.stringify({ argv: process.argv.slice(2), token: process.env.EAS_TEST_TOKEN || null, leaked: process.env.UNRELATED_SECRET || null, cwd: process.cwd() }) + '\\n');
if (sc.stdout) process.stdout.write(sc.stdout);
if (sc.stderr) process.stderr.write(sc.stderr);
process.exit(sc.code || 0);
`;

/** @returns {{ bin: string, dir: string, set: (sc: object) => void, calls: () => object[] }} */
export function fakeEas(scenario = { stdout: JSON.stringify([{ id: 'b-1', status: 'NEW' }]) }) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'teamwain-fake-eas-')));
  const bin = join(dir, 'eas');
  writeFileSync(bin, SCRIPT);
  chmodSync(bin, 0o755);
  const set = (sc) => writeFileSync(join(dir, 'scenario.json'), JSON.stringify(sc));
  set(scenario);
  const calls = () => (existsSync(join(dir, 'calls.jsonl')) ? readFileSync(join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  return { bin, dir, set, calls };
}

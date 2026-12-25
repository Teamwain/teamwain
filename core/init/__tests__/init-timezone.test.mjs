// T74g (#881): `teamwain init` takes the time zone from `--timezone`, else from this computer; the library (`setup --ci` on a machine of GitHub) never guesses.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { LANGUAGES } from '#core/i18n/index.mjs';
import { cronsForZone } from '../cron-zone.mjs';
import { computerTimezone, runInit } from '../init.mjs';
import { read, tmp, tree } from './helpers.mjs';

const BIN = join(import.meta.dirname, '..', '..', '..', 'bin', 'teamwain.mjs');
/** The real process on a computer whose time zone is `tz`. */
const teamwain = (tz, ...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, TZ: tz } });
const init = (tz, dir, ...extra) => teamwain(tz, 'init', '--repo', 'acme/demo', '--teamwain-dir', '/srv/pin', '--dir', dir, ...extra);
const json = (dir, path) => JSON.parse(read(dir, path));
const zones = (dir) => [json(dir, 'teamwain.config.json').project.timezone, json(dir, 'deploy/release-train.json').timezone, json(dir, 'deploy/work-queue.json').timezone];
const captain = (dir) => [...read(dir, '.github/workflows/teamwain-captain.yml').matchAll(/- cron: '([^']+)'/g)].map((m) => m[1]);

describe('teamwain init: the time zone', () => {
  for (const [what, computer, args, zone] of [
    ['the computer decides without the option', 'America/New_York', [], 'America/New_York'],
    ['the option wins over the computer', 'America/New_York', ['--timezone', 'Asia/Tokyo'], 'Asia/Tokyo'],
    ['UTC can be asked for', 'America/New_York', ['--timezone', 'UTC'], 'UTC'],
    ['a computer in UTC', 'UTC', [], 'UTC'],
  ]) {
    test(`${what}: config, data, crons and the report`, () => {
      const dir = tmp();
      const r = init(computer, dir, ...args);
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.deepEqual(zones(dir), [zone, zone, zone]);
      assert.deepEqual(captain(dir), cronsForZone({ timeZone: zone })['captain.yml']);
      assert.ok(r.stdout.includes(`time zone: ${zone} (`), r.stdout);
      const check = teamwain('Europe/London', 'sync', '--check', '--dir', dir);
      assert.equal(check.status, 0, `another computer changes nothing: ${check.stdout}`);
    });
  }
  test('a wrong name is refused and nothing is written; `sync` does not take the option', () => {
    for (const bad of ['Mars/Olympus', '', 'x y']) {
      const dir = tmp();
      const r = init('Europe/Prague', dir, '--timezone', bad);
      assert.equal(r.status, 2, bad);
      assert.match(r.stdout, /--timezone must be a time zone name/);
      assert.deepEqual(tree(dir), []);
    }
    assert.equal(teamwain('Europe/Prague', 'sync', '--timezone', 'UTC').status, 2);
  });
  test('the report names the zone in every language', () => {
    for (const lang of LANGUAGES) {
      const r = runInit({ dir: tmp(), repo: 'acme/demo', language: lang, timezone: 'Asia/Tokyo', dryRun: true });
      const line = r.lines.find((l) => l.includes('Asia/Tokyo'));
      assert.match(line ?? '', /project\.timezone.*teamwain\.config\.json.*teamwain sync/, lang);
    }
  });
});

test('computerTimezone: a zone the runtime does not know = undefined; runInit without a zone stays in UTC on any computer', (t) => {
  const real = Intl.DateTimeFormat;
  let zone = 'America/New_York';
  t.mock.method(Intl, 'DateTimeFormat', function (...args) {
    return args.length ? new real(...args) : { resolvedOptions: () => ({ timeZone: zone }) };
  });
  assert.equal(computerTimezone(), 'America/New_York');
  const dir = tmp();
  assert.equal(runInit({ dir, repo: 'acme/demo' }).code, 0);
  assert.deepEqual(zones(dir), ['UTC', 'UTC', 'UTC']);
  for (zone of [undefined, '', 'Mars/Olympus']) assert.equal(computerTimezone(), undefined, String(zone));
});

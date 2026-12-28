// T24l (#755): which hosts count as local, and that the adapter and the bash copy in the agent-session workflow agree.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseEndpoint } from '../lib/constants.mjs';

const wf = readFileSync(new URL('../../../.github/workflows/teamwain-lib-agent-session.yml', import.meta.url), 'utf8');
const PRIV = /^ +priv='([^']+)'$/m.exec(wf)?.[1];
const bashPrivate = (host) => spawnSync('bash', ['-c', 'h="${H,,}"; [[ "$h" =~ $P ]]'], { env: { PATH: process.env.PATH, H: host, P: PRIV } }).status === 0;
const jsPrivate = (host) => parseEndpoint(`http://${host.includes(':') ? `[${host}]` : host}/v1`)?.private;

const LOCAL = ['10.0.0.5', '127.0.0.1', '192.168.1.1', '169.254.1.2', '172.16.0.1', '172.31.255.255', 'localhost', 'LOCALHOST', 'server', 'server.local', 'gpu.internal', '::1', 'fd12:3456::1'];
const PUBLIC = ['10.evil.example.com', '127.0.0.1.nip.io', '192.168.1.1.example.com', '169.254.1.2.example.com', '172.16.0.1.example.com', '10.0.0.example.com', '172.32.0.1', '11.0.0.1', '110.0.0.1', 'api.example.com', '2001:db8::1'];

describe('local address of a model server', () => {
  test('the workflow has its pattern', () => assert.ok(PRIV));
  test('local hosts: adapter and workflow', () => {
    for (const h of LOCAL) assert.deepEqual([jsPrivate(h), bashPrivate(h)], [true, true], h);
  });
  test('public hosts: adapter and workflow', () => {
    for (const h of PUBLIC) assert.deepEqual([jsPrivate(h), bashPrivate(h)], [false, false], h);
  });
});

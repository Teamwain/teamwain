// T114 (#1167): the name of an account on GitHub in one place, and who may write into the project of a company.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isLogin, isLoginOrBot } from '../login.mjs';
import { belongs, mayWrite } from '../may-write.mjs';

const read = (path) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
const FINE = ['jana', 'Jana-Nova', 'a', '1a', 'a-', 'a'.repeat(39), 'jana_acme', 'jana-nova_acme1', 'acme_admin'];
const BAD = ['', '-jana', '_acme', 'jana_', 'jana__acme', 'jana_a_b', 'jana_ac-me', 'a'.repeat(40), `${'a'.repeat(35)}_acme`, 'jana acme', 'jana/acme', '../x', 'jana\n', 'jana@acme', 'jana[bot]', 'žaneta', null, undefined, 7, {}];

describe('the name of an account', () => {
  test('of a person, of a company, and of an account a company runs for its people', () => {
    for (const v of FINE) assert.ok(isLogin(v) && isLoginOrBot(v), v); for (const v of BAD) assert.equal(isLogin(v), false, String(v));
    assert.ok(isLoginOrBot('dependabot[bot]')); for (const v of ['[bot]', '-x[bot]', 'x[bot]y', 'x_y[bot]', ...BAD.filter((b) => b !== 'jana[bot]')]) assert.equal(isLoginOrBot(v), false, String(v));
  });
  test('the wizard and its server know the same names', () => {
    for (const [path, name] of [['worker/src/input.mjs', 'LOGIN_RE'], ['wizard/js/model.js', 'OWNER_RE'], ['wizard/js/pages.js', 'OWNER']]) {
      const re = new RegExp(new RegExp(`${name} = /(.+?)/;`).exec(read(path))[1]);
      for (const v of FINE) assert.ok(re.test(v), `${path} ${v}`); for (const v of BAD.filter((b) => typeof b === 'string')) assert.equal(re.test(v), false, `${path} ${v}`);
    }
  });
});

describe('who may write', () => {
  const says = (permission) => async (path) => { assert.equal(path, '/repos/acme/x/collaborators/jana_acme/permission'); if (permission instanceof Error) throw permission; return { permission }; }, may = (answer, who = 'jana_acme') => mayWrite(says(answer), 'acme/x', who);
  test('only the right itself, and no answer is not a no', async () => {
    assert.deepEqual([await may('admin'), await may('write'), await may('read'), await may('none'), await may(undefined)], [true, true, false, false, false]);
    assert.equal(await may(Object.assign(new Error('Not Found'), { status: 404 })), false); assert.equal(await may(new Error('gh: Not Found (HTTP 404)')), false);
    for (const e of [new Error('fetch failed'), Object.assign(new Error('x'), { status: 502 }), new Error('gh: HTTP 403 rate limit')]) assert.equal(await may(e), null, e.message);
    const down = (e) => mayWrite(async (path) => { throw Object.assign(new Error(`GET ${path}: ${e.message}`), e.status ? { status: e.status } : {}); }, 'acme/shop-404', 'jana-404'); for (const e of [{ message: '502', status: 502 }, { message: 'HTTP 502' }]) assert.equal(await down(e), null, 'a number in a name is no answer'); assert.deepEqual([await down({ message: 'x', status: 404 }), await down({ message: 'HTTP 404' })], [false, false]);
    const never = () => { throw new Error('asked'); }; for (const v of BAD) assert.equal(await mayWrite(never, 'acme/x', v), false, String(v));
  });
  test('in the project of a person GitHub`s own word is enough, in the one of a company it is not; a robot never', async () => {
    const item = (author_association, type = 'User') => ({ author_association, user: { login: 'jana_acme', type } }), none = async () => { throw new Error('asked'); };
    assert.deepEqual([await belongs(none, 'acme/x', item('COLLABORATOR'), { company: false }), await belongs(none, 'acme/x', item('CONTRIBUTOR'), { company: false }), await belongs(none, 'acme/x', item('OWNER'), { company: true })], [true, false, true]);
    assert.deepEqual([await belongs(says('read'), 'acme/x', item('MEMBER'), { company: true }), await belongs(says('write'), 'acme/x', item('CONTRIBUTOR'), { company: true }), await belongs(none, 'acme/x', item('MEMBER', 'Bot'), { company: true })], [false, true, false]);
  });
});

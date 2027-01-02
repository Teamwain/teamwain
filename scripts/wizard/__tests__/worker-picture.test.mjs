// The picture of an app for the gallery: what somebody else wrote into a comment must never get to the page as anything but a small WebP picture made by the project itself.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { PICTURE_MAX, pictureOf } from '../../../worker/src/picture.mjs';

const webp = (size = 60) => `data:image/webp;base64,${Buffer.concat([Buffer.from('RIFF0000WEBPVP8 '), Buffer.alloc(size)]).toString('base64')}`;
const say = (address, user = { login: 'github-actions[bot]', type: 'Bot' }) => ({ body: `Preview\n<!-- teamwain-picture v1 ${address} -->`, user });
const LOOK = { body: '**Look:** x\n<!-- teamwain-look v1 {"title":"Stock"} -->', user: { login: 'jana', type: 'User' }, author_association: 'OWNER' };

describe('the picture of an app', () => {
  test('the newest picture of the project goes first, the drawing of the plan only without one', () => {
    assert.deepEqual(pictureOf([say(webp(60)), say(webp(90)), LOOK]), { picture: webp(60), look: null });
    assert.deepEqual(pictureOf([LOOK]), { picture: null, look: { title: 'Stock' } });
    assert.deepEqual(pictureOf([LOOK, say(webp())]), { picture: webp(), look: null });
    assert.deepEqual(pictureOf([]), { picture: null, look: null });
  });
  test('a picture written by a person or by another bot, another type, a lie about the type, a too big one, or anything around it: not passed on', () => {
    const none = { picture: null, look: null };
    for (const user of [{ login: 'mallory', type: 'User' }, { login: 'github-actions[bot]', type: 'User' }, { login: 'evil[bot]', type: 'Bot' }, undefined]) assert.deepEqual(pictureOf([{ ...say(webp()), user: user ?? null }]), none);
    const svg = `data:image/svg+xml;base64,${Buffer.from('<svg onload="x"/>').toString('base64')}`;
    for (const bad of [svg, 'https://example.test/x.webp', `data:image/webp;base64,${Buffer.from('<svg onload=alert(1)>').toString('base64')}`, webp(PICTURE_MAX), `${webp()}" onerror="x`]) assert.deepEqual(pictureOf([say(bad)]), none, bad.slice(0, 40));
  });
  test('a drawing of a stranger in a public project is not shown', () => { for (const author_association of ['NONE', 'CONTRIBUTOR', undefined]) assert.equal(pictureOf([{ ...LOOK, author_association }]).look, null); });
  test('a broken drawing is passed over', () => { assert.deepEqual(pictureOf([{ body: '<!-- teamwain-look v1 {broken} -->' }, LOOK]).look, { title: 'Stock' }); });
});

// Tests of the payment link check (T18b). Fake secret keys are built from pieces so that no secret scanner mistakes this file for a leak.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PAYMENT_LIMITS, isPaidReturn, paymentLink } from './payments.ts';

test('a Stripe Payment Link passes (both hosts, test links, a query)', () => {
  for (const ok of ['https://buy.stripe.com/test_abc123XYZ', 'https://buy.stripe.com/abc123', 'https://checkout.stripe.com/c/pay/cs_test_a1b2', 'https://buy.stripe.com/abc?prefilled_email=a%40b.cz&locale=cs', '  https://buy.stripe.com/abc123  ']) {
    assert.equal(paymentLink(ok), ok.trim(), ok);
  }
});

test('other domains, look-alikes, http, javascript: and tricks are refused', () => {
  const bad = [
    'https://evil.example/pay', 'https://buy.stripe.com.evil.example/x', 'https://evilbuy.stripe.com/x', 'https://stripe.com/x', 'https://dashboard.stripe.com/x',
    'http://buy.stripe.com/abc', 'javascript:alert(1)', 'data:text/html,<b>x</b>', 'ftp://buy.stripe.com/abc', '//buy.stripe.com/abc', 'buy.stripe.com/abc',
    'https://buy.stripe.com@evil.example/abc', 'https://user:pw@buy.stripe.com/abc', 'https://buy.stripe.com:8443/abc', 'https://buy.stripe.com\\@evil.example/abc',
    'https://buy.stripe.com/', 'https://buy.stripe.com', 'https://buy.stripe.com/a b', 'https://buy.stripe.com/a"onclick="x', 'https://buy.stripe.com/a<script>', 'https://buy.stripe.com/abc#frag',
    'HTTPS://BUY.STRIPE.COM/abc', 'https://buy.stripe.com/abc\nhttps://evil.example',
    `https://buy.stripe.com/${'a'.repeat(PAYMENT_LIMITS.pathMax + 1)}`, `https://buy.stripe.com/a?${'q'.repeat(PAYMENT_LIMITS.queryMax + 1)}`,
  ];
  for (const b of bad) assert.equal(paymentLink(b), '', JSON.stringify(b));
});

test('an empty, missing or non-text link gives no button', () => {
  for (const v of ['', '   ', undefined, null, 42, {}, []]) assert.equal(paymentLink(v), '', String(v));
});

test('a secret key is never accepted as a link, whatever it is glued to', () => {
  const fake = [['sk', '_live_', 'a1B2c3D4e5F6g7H8i9J0k1L2'].join(''), ['whsec', '_', 'a1B2c3D4e5F6g7H8i9J0k1L2'].join('')];
  for (const k of fake) { assert.equal(paymentLink(k), ''); assert.equal(paymentLink(`https://evil.example/${k}`), ''); }
});

test('the return from Stripe is recognised by paid=1 only', () => {
  for (const yes of ['?paid=1', '?a=b&paid=1', 'https://x.github.io/app/?paid=1&session=cs_1', 'https://x.github.io/app/?paid=1#top']) assert.equal(isPaidReturn(yes), true, yes);
  for (const no of ['', '?paid=0', '?paid=10', '?unpaid=1', '?x=paid=1', 'https://x.github.io/app/#paid=1', undefined, null, 1]) assert.equal(isPaidReturn(no), false, String(no));
});

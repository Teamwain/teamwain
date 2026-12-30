// brand/theme.js — light or dark (T100a, #1116). Every page of Teamwain starts light and the device decides nothing; dark comes only from the switch `[data-look-switch]` and is remembered in this browser.
// Loaded in the <head>, before the first paint. A blocked storage only means that the choice lasts until the page is closed. The administration does not load it, its look follows the device.
(function () {
  'use strict';
  var KEY = 'teamwain.look';
  var page = document.documentElement;

  function saved() { try { return window.localStorage.getItem(KEY); } catch (e) { return null; } }
  function show(dark) {
    page.setAttribute('data-theme', dark ? 'dark' : 'light');
    Array.prototype.forEach.call(document.querySelectorAll('[data-look-switch]'), function (b) { b.setAttribute('aria-pressed', String(dark)); });
  }
  show(saved() === 'dark');
  document.addEventListener('DOMContentLoaded', function () { show(page.getAttribute('data-theme') === 'dark'); });
  document.addEventListener('click', function (e) {
    if (!e.target.closest || !e.target.closest('[data-look-switch]')) return;
    var dark = page.getAttribute('data-theme') !== 'dark';
    show(dark);
    try { window.localStorage.setItem(KEY, dark ? 'dark' : 'light'); } catch (x) { /* nothing is remembered */ }
    window.dispatchEvent(new Event('teamwain-look')); // the page for a file in its frame (wizard/js/soubor-ram.js) follows
  });
}());

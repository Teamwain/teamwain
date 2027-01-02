// wizard/js/leave.js — the person presses "Sign out": nothing of theirs stays in this browser (CH64). Not the unfinished idea, the approved text of a file, the name of a project or a company, or their choices.
// A tab cannot reach the storage of another tab, so the sign-out is shared as a mark: every sign-out makes a new one, and a tab remembers the one it was loaded with. A page with an older mark writes nothing any more, loads itself again and
// throws away what its tab holds. The same holds for a closed tab that the browser brings back. What lies in the shared storage carries the mark too, so a page of an older wizard cannot bring it back. No clock decides: it may be put back.
// Only the button does this. A sign-in that ends by itself, or the way to another account, keeps the idea. Kept: the language, the mark (a random number) and the time of `over` in draft.js.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) { module.exports = factory(); return; }
  root.WizardLeave = factory();
  root.WizardLeave.arrive(root);
  root.addEventListener('storage', function (e) { if (e.key === root.WizardLeave.LEFT) root.location.reload(); });
  root.addEventListener('pageshow', function (e) { if (e.persisted && root.WizardLeave.isOver(root)) root.location.reload(); }); // "Back" shows a page as it was, without loading it
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var LEFT = 'teamwain.wizard.left', TAB = 'teamwain.wizard.tab';
  /** What a tab keeps about the person, and what the whole browser does. A new key of the wizard belongs here (leave.test.mjs looks for it). */
  var OF_TAB = ['draft', 'file', 'visit', 'files', 'office', 'open'].map(key), OF_BROWSER = ['draft', 'defaults'].map(key), ARRIVAL = key('arrival');
  var loaded = new WeakMap(); // the mark of this page also where the storage of the tab is blocked
  function key(name) { return 'teamwain.wizard.' + name; }

  function get(win, area, k) { try { return win[area].getItem(k); } catch (e) { return null; } }
  function put(win, area, k, v) { try { if (v === null) win[area].removeItem(k); else win[area].setItem(k, v); } catch (e) { /* blocked: nothing is kept there either */ } }
  function wipe(win, area, keys) { keys.forEach(function (k) { put(win, area, k, null); }); }
  /** The mark of the last sign-out in this browser, '' = nobody has signed out yet. */
  function mark(win) { return get(win, 'localStorage', LEFT) || ''; }
  function seen(win) { return loaded.has(win) ? loaded.get(win) : get(win, 'sessionStorage', TAB) || ''; }

  /** Was there a sign-out since this page was loaded? Then it is over: it must not write anything. */
  function isOver(win) { return isOld(win, seen(win)); }
  /** Something read from the shared storage: does it come from before the last sign-out (a page of an older wizard wrote it, or the cleaning was cut off)? `of` = the mark it carries. */
  function isOld(win, of) { var now = mark(win); return now !== '' && now !== of; } // no mark at all = nobody has signed out, or the person has cleared the browser: then nothing is thrown away

  /** Has the address just brought this invitation (`fresh` of invite.js)? Then it is for whoever is here now. */
  function came(win) { try { return JSON.parse(get(win, 'sessionStorage', ARRIVAL)).fresh === true; } catch (e) { return false; } }
  /** Every load of the page, before anything is read. */
  function arrive(win) {
    loaded.delete(win);
    if (isOver(win)) wipe(win, 'sessionStorage', came(win) ? OF_TAB : OF_TAB.concat(ARRIVAL));
    loaded.set(win, mark(win)); put(win, 'sessionStorage', TAB, mark(win));
  }

  /** The button. First the mark, so that the other tabs stop writing, then the cleaning. `demo` has a storage of its own and nobody signed in. */
  function signOut(win, demo) {
    if (demo) { wipe(win, 'sessionStorage', OF_TAB.map(function (k) { return k + '.demo'; })); return; }
    put(win, 'localStorage', LEFT, String(Math.random()).slice(2) + String(Math.random()).slice(2));
    wipe(win, 'localStorage', OF_BROWSER); wipe(win, 'sessionStorage', OF_TAB.concat(ARRIVAL));
  }

  return { LEFT: LEFT, TAB: TAB, OF_TAB: OF_TAB, OF_BROWSER: OF_BROWSER, ARRIVAL: ARRIVAL, mark: mark, seen: seen, isOver: isOver, isOld: isOld, arrive: arrive, signOut: signOut };
});

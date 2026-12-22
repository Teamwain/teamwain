// ui/js/keep.js — keeps the place of the person across a repaint (T86a, #777): the field or button with the cursor, the selection and the opened parts (<details data-keep>).
// A classic script (window.TeamwainKeep) and a CommonJS module (tests). Everything stays in a variable; nothing is stored or sent. Typed values are restored by app.js and composer.js.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TeamwainKeep = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  var MARKS = ['data-idea-go', 'data-copy', 'href'];

  /** A selector that finds the same element in the next painting, or ''. */
  function selectorOf(el) {
    var id = el.getAttribute('id');
    if (id) return '[id="' + id + '"]';
    var role = el.getAttribute('data-role');
    if (el.getAttribute('data-composer')) return '[data-composer="' + el.getAttribute('data-composer') + '"][data-role="' + role + '"]';
    var parent = el.parentNode;
    if (parent && parent.getAttribute && parent.getAttribute('data-keep')) return 'details[data-keep="' + parent.getAttribute('data-keep') + '"] > summary';
    for (var i = 0; i < MARKS.length; i += 1) if (el.getAttribute(MARKS[i])) return '[' + MARKS[i] + '="' + el.getAttribute(MARKS[i]) + '"]';
    return '';
  }

  function snapshot(box, doc) {
    var open = Array.prototype.slice.call(box.querySelectorAll('details[data-keep]')).filter(function (d) { return d.open; }).map(function (d) { return d.getAttribute('data-keep'); });
    var el = doc.activeElement;
    var focus = null;
    if (el && el !== box && box.contains(el)) {
      var screen = el.closest('.screen'); // the same link may be on two screens
      var selector = selectorOf(el);
      var index = selector ? Array.prototype.indexOf.call((screen || box).querySelectorAll(selector), el) : 0; // several elements may share an address
      if (selector) focus = { screen: screen ? screen.getAttribute('id') : '', selector: selector, index: index, start: el.selectionStart, end: el.selectionEnd, direction: el.selectionDirection };
    }
    return { open: open, focus: focus };
  }

  function restore(box, saved) {
    saved.open.forEach(function (key) { var d = box.querySelector('details[data-keep="' + key + '"]'); if (d) d.open = true; });
    var f = saved.focus;
    if (!f) return;
    var scope = f.screen ? box.querySelector('[id="' + f.screen + '"]') : box;
    var found = scope ? scope.querySelectorAll(f.selector) : [];
    var el = found[f.index] || found[0];
    if (!el) return;
    el.focus({ preventScroll: true });
    if (typeof f.start === 'number' && el.setSelectionRange) el.setSelectionRange(f.start, f.end, f.direction);
  }

  return { snapshot: snapshot, restore: restore };
});

// wizard/js/plan-blocks.js — the plan as blocks (Filip, 2 January 2027): what the app will do, one block for each step. The person drags them into their own order, rewrites them, takes one away or writes one of their own.
// Nothing new is written into the project: a changed order is the same "Different: …" the person could write by hand, so a project of any version takes it, and the AI answers with a plan in that order.
// `list`, `changed`, `note`, `render` are pure and every value is escaped (it was written by the AI); `attach` listens on the page. The same file runs in the browser (window.WizardPlanBlocks) and in the tests (CommonJS).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(); else root.WizardPlanBlocks = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /** MAX_TEXT = one item of a plan (PLAN_LIMITS of core/connections/plan.mjs), OLD_ROOM = the lines of a plan before 0.15.0, GONE = enough to know which step it was, WHOLE = the order, the note and the answers together: the project reads 2000 characters of an answer (LIMITS.change of format.mjs). */
  var MAX_TEXT = 120, OLD_ROOM = 5, GONE = 40, WHOLE = 1850, EDGE = 70, SCROLL = 12;
  /** How many steps the project can give back; a plan of an older version says nothing about it. */
  function room(s) { return (s.plan && s.plan.room) || OLD_ROOM; }

  /** A block: `text`, `own` = written by the person. Until something is changed, they are the lines of the plan. */
  function list(s) { return s.blocks || (s.plan ? s.plan.does.map(function (x) { return { text: x, own: false }; }) : []); }
  function texts(items) { return items.map(function (x) { return x.text.trim(); }); }
  /** A step that is written and not added yet counts too: nothing a person wrote is left behind. */
  function all(s) { var half = String(s.blockNew || '').trim(); return list(s).filter(function (x) { return x.text.trim(); }).concat(half ? [{ text: half, own: true }] : []); }
  function changed(s) { return !!s.plan && (!!s.blocks || !!String(s.blockNew || '').trim()) && JSON.stringify(texts(all(s))) !== JSON.stringify(s.plan.does); }
  /** Does the project read all of it? */
  function fits(said, answers) { return answers.reduce(function (n, a) { return n + String(a || '').trim().length + 4; }, said.length) <= WHOLE; }

  /** The sentence for the project: the order, which of the steps are the person's, what was taken away. `words` = tr. */
  function note(s, tr) {
    if (!changed(s)) return '';
    var items = all(s), now = texts(items);
    var gone = s.plan.does.filter(function (x) { return now.indexOf(x) < 0 && !items.some(function (b) { return b.was === x; }); });
    return (tr('building.plan.blocks.order') + ' ' + items.map(function (x, n) { return (n + 1) + ') ' + x.text.trim() + (x.own ? ' (' + tr('building.plan.blocks.mine') + ')' : ''); }).join('; ')
      + (gone.length ? '. ' + tr('building.plan.blocks.without') + ' ' + gone.map(function (x) { return x.length > GONE ? x.slice(0, GONE).trim() + '…' : x; }).join('; ') : ''));
  }

  /** `o`: esc, tr. */
  function render(s, o) {
    var esc = o.esc, t = function (k, v) { return esc(o.tr('building.plan.blocks.' + k, v)); }, items = list(s), full = items.length >= room(s);
    return '<p class="hint" id="blocks-hint">' + t('hint') + '</p><ol class="blocks" aria-describedby="blocks-hint">' + items.map(function (x, n) {
      var at = { n: n + 1 };
      return '<li class="block' + (x.own ? ' own' : '') + '" data-block="' + n + '"><button type="button" class="tool grip" id="block-grip-' + n + '" aria-label="' + t('move', at) + '"></button>'
        + '<textarea id="block-' + n + '" rows="2" maxlength="' + MAX_TEXT + '" aria-label="' + t('step', at) + '">' + esc(x.text) + '</textarea>'
        + '<span class="tools"><button type="button" class="tool" id="block-up-' + n + '" data-action="block-up" data-n="' + n + '" aria-label="' + t('sooner', at) + '"' + (n ? '' : ' disabled') + '>↑</button><button type="button" class="tool" id="block-down-' + n + '" data-action="block-down" data-n="' + n + '" aria-label="' + t('later', at) + '"' + (n < items.length - 1 ? '' : ' disabled') + '>↓</button>'
        + '<button type="button" class="tool" id="block-out-' + n + '" data-action="block-out" data-n="' + n + '" aria-label="' + t('out', at) + '"' + (items.length > 1 ? '' : ' disabled') + '>×</button></span></li>';
    }).join('') + '</ol>'
      + (full ? '<p class="hint">' + t('full', { n: room(s) }) + '</p>' : '<div class="field"><label for="block-new">' + t('add') + '</label><input type="text" id="block-new" maxlength="' + MAX_TEXT + '" autocomplete="off" value="' + esc(s.blockNew || '') + '"></div><div class="row"><button type="button" class="btn" data-action="block-add">' + t('add.button') + '</button></div>')
      + (changed(s) ? '<div class="row"><button type="button" class="btn quiet" data-action="block-back">' + t('back') + '</button></div>' : '');
  }

  /** `o`: plan() = the state of the plan, paint, tr = the words of the page, doc. */
  function create(o) {
    function own() { var s = o.plan(); if (!s.blocks) s.blocks = list(s); return s.blocks; }
    function focus(id) { var el = o.doc.getElementById(id); if (el && !el.disabled) el.focus(); }
    function move(n, to, id) { var b = own(); if (!b[n] || to < 0 || to >= b.length || to === n) return; b.splice(to, 0, b.splice(n, 1)[0]); o.paint(); var b2 = o.doc.getElementById((id || '') + to); focus(id && b2 && !b2.disabled ? id + to : 'block-grip-' + to); }
    function add() {
      var s = o.plan(), text = String(s.blockNew || '').replace(/\s+/g, ' ').trim(); if (!text) { focus('block-new'); return; }
      if (own().length < room(s)) { s.blocks.push({ text: text.slice(0, MAX_TEXT), own: true }); s.blockNew = ''; o.paint(); focus(s.blocks.length < room(s) ? 'block-new' : 'block-' + (s.blocks.length - 1)); }
    }
    /** While somebody writes, only the main button learns what it will send: a repaint would take away the button they are about to press. */
    function main() {
      var mine = changed(o.plan()), b = o.doc.querySelector('[data-action="' + (mine ? 'plan-yes' : 'plan-blocks-send') + '"]'); if (!b) return;
      b.setAttribute('data-action', mine ? 'plan-blocks-send' : 'plan-yes'); b.textContent = o.tr('building.plan.' + (mine ? 'blocks.send' : 'yes'));
    }
    var at = function (el) { return Number(el.getAttribute('data-n')); };
    /** The others make room while the finger moves; nothing is repainted before it lifts. */
    function drag(ev) {
      var grip = ev.target.closest && ev.target.closest('.grip'); if (!grip || ev.button) return; ev.preventDefault();
      var li = grip.closest('.block'), all = Array.prototype.slice.call(li.parentNode.children), n = all.indexOf(li), win = o.doc.defaultView, y = ev.clientY + win.scrollY, boxes = all.map(function (x) { return x.getBoundingClientRect(); }), to = n, step = boxes[n].height + (boxes[1] ? boxes[1].top - boxes[0].bottom : 0);
      grip.setPointerCapture(ev.pointerId); li.classList.add('held');
      function go(e) {
        var by = e.clientY + win.scrollY - y, middle = boxes[n].top + boxes[n].height / 2 + by; li.style.transform = 'translateY(' + by + 'px)';
        to = boxes.filter(function (b, i) { return i !== n && b.top + b.height / 2 < middle; }).length;
        all.forEach(function (x, i) { if (i !== n) x.style.transform = i > n && i <= to ? 'translateY(-' + step + 'px)' : i < n && i >= to ? 'translateY(' + step + 'px)' : ''; });
        if (e.clientY < EDGE) win.scrollBy(0, -SCROLL); else if (e.clientY > win.innerHeight - EDGE) win.scrollBy(0, SCROLL);
      }
      function end(e) {
        ['pointermove', 'pointerup', 'pointercancel'].forEach(function (k) { grip.removeEventListener(k, k === 'pointermove' ? go : end); });
        li.classList.remove('held'); all.forEach(function (x) { x.style.transform = ''; }); if (e.type === 'pointerup') move(n, to);
      }
      grip.addEventListener('pointermove', go); grip.addEventListener('pointerup', end); grip.addEventListener('pointercancel', end);
    }
    return {
      actions: {
        'block-up': function (el) { move(at(el), at(el) - 1, 'block-up-'); }, 'block-down': function (el) { move(at(el), at(el) + 1, 'block-down-'); },
        'block-out': function (el) { var b = own(); if (b.length > 1) { b.splice(at(el), 1); o.paint(); focus('block-grip-' + Math.min(at(el), b.length - 1)); } },
        'block-add': add, 'block-back': function () { Object.assign(o.plan(), { blocks: null, blockNew: '' }); o.paint(); focus('block-grip-0'); },
      },
      attach: function (el) {
        el.addEventListener('pointerdown', drag);
        el.addEventListener('input', function (ev) { var m = /^block-(\d+)$/.exec(ev.target.id); if (ev.target.id === 'block-new') { o.plan().blockNew = ev.target.value; main(); } else if (m) { var b = own()[Number(m[1])]; if (b.was === undefined && !b.own) b.was = b.text; b.text = ev.target.value.replace(/\s+/g, ' '); main(); } });
        el.addEventListener('keydown', function (ev) {
          if (ev.target.id === 'block-new' && ev.key === 'Enter') { ev.preventDefault(); add(); return; }
          var m = /^block-grip-(\d+)$/.exec(ev.target.id), by = { ArrowUp: -1, ArrowDown: 1 }[ev.key]; if (m && by) { ev.preventDefault(); move(Number(m[1]), Number(m[1]) + by); }
        });
      },
    };
  }
  return { all: all, fits: fits, room: room, list: list, changed: changed, note: note, render: render, create: create, MAX_TEXT: MAX_TEXT, OLD_ROOM: OLD_ROOM, WHOLE: WHOLE };
});

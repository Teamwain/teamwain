// wizard/js/look.js — the look of the app inside the plan, read back and drawn as a small phone with the main screen. PURE; the same file runs in the browser (window.WizardLook) and in the tests (CommonJS).
// The values come from a comment anybody with the right to write may change: the rules of core/connections/look.mjs are kept here too (scripts/wizard/__tests__/look.test.mjs compares them), and the picture is our own SVG:
// nothing from the plan becomes markup, a style or an address. Colours in it are those of the app being planned, not of this page.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WizardLook = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const LIMITS = Object.freeze({ title: 30, menu: 4, label: 16, rows: 3, row: 40, button: 20, why: 140, textContrast: 4.5, areaContrast: 3 });
  const STYLES = Object.freeze({ calm: { font: 'Inter, system-ui, sans-serif', radius: 12 }, bold: { font: 'Inter, system-ui, sans-serif', radius: 6 }, playful: { font: 'system-ui, sans-serif', radius: 20 }, classic: { font: 'Georgia, serif', radius: 4 } });
  const LAYOUTS = Object.freeze(['list', 'form', 'table', 'cards', 'calendar']);
  /** How light the text of a new app is (templates/design/tokens.json): the ground has to carry it. Its colours in the picture are --app-* of brand/theme.css, set by app.css. */
  const TEXT_LUMINANCE = 0.007441;
  /** The line of the plan in the languages the project writes it in: a copy of `connections.plan.look.*` (the same test compares them). */
  const SAID = Object.freeze({
    cs: { label: 'Vzhled', style: { calm: 'klidný', bold: 'výrazný', playful: 'hravý', classic: 'klasický' }, layout: { list: 'seznam', form: 'formulář', table: 'tabulka', cards: 'karty', calendar: 'kalendář' }, line: '{style} · {layout} · barva {primary}, text na ní {onPrimary}, pozadí {background} · nadpis „{title}“ · menu: {menu} · ukázka: {rows} · tlačítko „{button}“', given: 'jen ukázka, platí vaše podklady' },
    en: { label: 'Look', style: { calm: 'calm', bold: 'bold', playful: 'playful', classic: 'classic' }, layout: { list: 'list', form: 'form', table: 'table', cards: 'cards', calendar: 'calendar' }, line: '{style} · {layout} · colour {primary}, text on it {onPrimary}, background {background} · heading “{title}” · menu: {menu} · sample: {rows} · button “{button}”', given: 'a sample only, your own design applies' },
    de: { label: 'Aussehen', style: { calm: 'ruhig', bold: 'kräftig', playful: 'verspielt', classic: 'klassisch' }, layout: { list: 'Liste', form: 'Formular', table: 'Tabelle', cards: 'Karten', calendar: 'Kalender' }, line: '{style} · {layout} · Farbe {primary}, Text darauf {onPrimary}, Hintergrund {background} · Überschrift „{title}“ · Menü: {menu} · Beispiel: {rows} · Schaltfläche „{button}“', given: 'nur ein Beispiel, es gilt Ihr Design' },
  });
  const LABELS = Object.freeze(Object.keys(SAID).map((l) => SAID[l].label));
  const MACHINE = /^<!-- teamwain-look v1 (\{.*\}) -->$/;
  /** What the project would change in a text (core/connections/clean.mjs): such a value is not drawn. */
  const UNCLEAN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>`@[\]*_~|\\]|:\/\/|\bwww\.|\s\s|^\s|\s$/iu;

  const luminance = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((s) => (s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (a, b) => { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const words = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max && !UNCLEAN.test(v);
  const list = (v, most, max) => v === undefined || (Array.isArray(v) && v.length <= most && v.every((x) => words(x, max)));

  /** The look, or null when any value of it is not what the project takes. */
  function read(look) {
    if (!look || typeof look !== 'object') return null;
    const colours = [look.primary, look.onPrimary, look.background].map((v) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : ''));
    const [primary, onPrimary, background] = colours;
    if (!colours.every(Boolean) || contrast(onPrimary, primary) < LIMITS.textContrast || (luminance(background) + 0.05) / (TEXT_LUMINANCE + 0.05) < LIMITS.textContrast || contrast(primary, background) < LIMITS.areaContrast) return null;
    if (!Object.prototype.hasOwnProperty.call(STYLES, look.style) || LAYOUTS.indexOf(look.layout) < 0 || !words(look.title, LIMITS.title) || !words(look.button, LIMITS.button) || !words(look.why, LIMITS.why)
      || !list(look.menu, LIMITS.menu, LIMITS.label) || !list(look.rows, LIMITS.rows, LIMITS.row) || (look.given !== undefined && typeof look.given !== 'boolean')) return null;
    return { primary, onPrimary, background, style: look.style, layout: look.layout, title: look.title, menu: (look.menu || []).slice(), rows: (look.rows || []).slice(), button: look.button, why: look.why, ...(look.given ? { given: true } : {}) };
  }

  /** The line for people of this look in one language (core/connections/look.mjs lookLines). */
  function said(look, w) {
    const value = { style: w.style[look.style], layout: w.layout[look.layout], primary: look.primary, onPrimary: look.onPrimary, background: look.background, title: look.title, menu: look.menu.join(', ') || '-', rows: look.rows.join('; ') || '-', button: look.button };
    return [w.line.replace(/\{(\w+)\}/g, (m, k) => value[k])].concat(look.given ? [w.given] : [], [look.why]).join(' · ');
  }
  /** The two lines of the plan: said once each, and the line for people is exactly the one of the drawn look. */
  const machine = (line) => { const m = MACHINE.exec(line.replace(/\s+$/, '')); return m ? m[1] : null; };
  const lineFor = (line) => { const m = /^\*\*([^*]{1,60}):\*\* (.+?) *$/.exec(line); return m && LABELS.indexOf(m[1]) >= 0 ? { name: m[1], text: m[2] } : null; };
  function parse(machines, seen) {
    if (machines.length !== 1 || seen.length !== 1) return null;
    let look = null; try { look = read(JSON.parse(machines[0])); } catch (e) { return null; }
    return look && Object.keys(SAID).some((l) => seen[0].name === SAID[l].label && seen[0].text === said(look, SAID[l])) ? look : null;
  }

  /** A phone of 240 × 440 with the main screen. `esc` escapes for an attribute and a text; `label` = what the picture says to who does not see it. */
  function svg(look, esc, label) {
    const style = STYLES[look.style], radius = style.radius, main = look.primary, on = look.onPrimary, rows = look.rows.length ? look.rows : ['', '', ''];
    const cut = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
    const rect = (x, y, w, h, fill, more) => '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" fill="' + fill + '"' + (more || '') + '/>';
    const text = (x, y, s, size, fill, more) => '<text x="' + x + '" y="' + y + '" font-size="' + size + '"' + (fill ? ' fill="' + fill + '"' : '') + (more || '') + '>' + esc(s) + '</text>';
    const round = (r) => ' rx="' + Math.min(r, radius) + '"', edge = ' class="edge"', ink = ' class="ink"', quiet = ' class="quiet"', line = ' class="line"', bold = ' font-weight="600"', middle = ' text-anchor="middle"';
    const body = {
      list: () => rows.map((r, i) => { const y = 84 + i * 46; return rect(18, y, 16, 16, 'none', ' stroke="' + main + '" stroke-width="2"' + round(4)) + text(44, y + 13, cut(r, 26), 13, '', ink) + rect(16, y + 30, 208, 1, '', line); }).join(''),
      form: () => rows.map((r, i) => { const y = 80 + i * 62; return text(18, y, cut(r, 30), 12, '', quiet) + rect(16, y + 8, 208, 34, 'none', edge + round(10)); }).join(''),
      table: () => rect(16, 76, 208, 30 + rows.length * 38, 'none', edge + round(8)) + rect(16, 76, 208, 28, main, ' opacity="0.16"' + round(8)) + rect(160, 76, 1, 30 + rows.length * 38, '', line)
        + rows.map((r, i) => { const y = 106 + i * 38; return rect(16, y, 208, 1, '', line) + text(24, y + 24, cut(r, 20), 12, '', ink) + rect(172, y + 16, 40, 6, '', line); }).join(''),
      cards: () => rows.map((r, i) => { const y = 74 + i * 72; return rect(16, y, 208, 60, 'none', edge + round(14)) + rect(16, y + 14, 5, 32, main) + text(32, y + 27, cut(r, 28), 13, '', ink) + rect(32, y + 38, 90, 6, '', line); }).join(''),
      calendar: () => Array.from({ length: 28 }, (x, i) => { const hit = i === 9 || i === 17 || i === 19; return rect(16 + (i % 7) * 30, 72 + Math.floor(i / 7) * 30, 26, 26, hit ? main : 'none', (hit ? '' : edge) + round(8)); }).join('')
        + rows.map((r, i) => text(18, 214 + i * 26, cut(r, 32), 12, '', ink)).join(''),
    }[look.layout]();
    const step = look.menu.length ? 240 / look.menu.length : 0;
    const menu = look.menu.map((m, i) => { const x = step * i + step / 2; return (i ? '' : rect(x - 18, 394, 36, 4, main, ' rx="2"')) + text(x, 420, cut(m, Math.floor(step / 7)), 11, i ? '' : main, middle + (i ? quiet : bold)); }).join('');
    return '<svg viewBox="-6 -6 252 452" role="img" aria-label="' + esc(label) + '" font-family="' + style.font + '" direction="ltr">'
      + rect(-4, -4, 248, 448, look.background, ' rx="30" class="look-frame"') + rect(0, 0, 240, 56, main, ' rx="24"') + rect(0, 30, 240, 26, main) + text(16, 38, cut(look.title, 24), 17, on, bold)
      + body + rect(16, 330, 208, 40, main, ' rx="' + radius + '"') + text(120, 355, look.button, 14, on, middle + bold) + (menu ? rect(0, 388, 240, 1, '', line) + menu : '') + '</svg>';
  }

  /** The card of the picture with its reason. `o`: esc, tr; `choose` = the person can ask for another one on this page. */
  function card(look, o, choose) {
    const esc = o.esc, label = o.tr('building.plan.design.alt').replace('{title}', () => look.title).replace('{menu}', () => look.menu.join(', ') || '–').replace('{rows}', () => look.rows.join(', ') || '–')
      .replace('{button}', () => look.button).replace('{color}', () => look.primary);
    return '<figure class="look-picture"><figcaption><h4>' + esc(o.tr('building.plan.design.title')) + '</h4></figcaption>' + svg(look, esc, label) + '<p>' + esc(look.why) + '</p><p class="hint">'
      + esc(o.tr('building.plan.design.made')) + (choose ? ' ' + esc(o.tr('building.plan.design.other').replace('{button}', () => o.tr('building.plan.no'))) : '') + '</p></figure>';
  }

  return { LIMITS, STYLES, LAYOUTS, TEXT_LUMINANCE, LABELS, SAID, contrast, read, machine, lineFor, parse, svg, card };
});

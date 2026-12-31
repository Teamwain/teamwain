// The look of the office (T103a, #1203): one column that reads well on a phone. Colours and sizes only from brand/theme.css, buttons, fields and boxes only from brand/components.css (both served behind the lock).
export const STYLE_PATH = '/office.css';

export const STYLE = `*, *::before { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: var(--weight-text) var(--size-body)/var(--leading-text) var(--font-text); }
:where(a:not(.btn)) { color: var(--link); }
h1, h2, h3, p, form, ul, figure { margin: 0; }
h1 { font-size: var(--size-title); font-weight: var(--weight-strong); line-height: var(--leading-head); }
h2 { font-size: var(--size-section); font-weight: var(--weight-strong); }
h3 { font-size: var(--size-body); font-weight: var(--weight-strong); }
:where(p:not(.fail)), small, .soft { color: var(--muted); }
strong { color: var(--text); font-weight: var(--weight-strong); }
.page { display: flex; flex-direction: column; gap: var(--space-6); max-width: calc(var(--width-page) + 2 * var(--space-4)); margin: 0 auto; padding: var(--space-5) var(--space-4) var(--space-7); }
.top { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); }
.top .brand { display: flex; align-items: center; gap: var(--space-2); min-height: var(--tap); color: var(--text); font-size: var(--size-card); font-weight: var(--weight-strong); text-decoration: none; }
.top img { display: block; height: 32px; max-width: 160px; object-fit: contain; }
nav { display: flex; flex-wrap: wrap; gap: var(--space-2); }
nav a { display: inline-flex; align-items: center; min-height: var(--tap); padding: 0 var(--space-3); border-radius: var(--radius-control); color: var(--muted); text-decoration: none; }
nav a:hover { background: var(--raised); }
nav a[aria-current] { background: var(--raised); color: var(--text); font-weight: var(--weight-strong); }
main { display: flex; flex-direction: column; gap: var(--space-6); }
.head, section, .stack { display: flex; flex-direction: column; gap: var(--space-3); }
.tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: var(--space-3); padding: 0; list-style: none; }
.tile { display: flex; align-items: center; gap: var(--space-4); min-height: 88px; padding: var(--space-4); color: var(--text); text-decoration: none; }
.tile:hover { background: var(--panel); }
.tile span { display: block; color: var(--muted); }
.icon { flex: none; display: grid; place-items: center; width: var(--control-big); height: var(--control-big); border-radius: var(--radius-control); background: var(--raised); color: var(--link); font-size: var(--size-card); font-weight: var(--weight-strong); }
.rows { padding: 0; list-style: none; border-top: var(--stroke); }
.rows > li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2) var(--space-4); padding: var(--space-3) 0; border-bottom: var(--stroke); }
.rows a.go { flex: 1 1 auto; display: flex; align-items: center; gap: var(--space-3); min-height: var(--tap); color: var(--text); text-decoration: none; }
.rows span { display: block; color: var(--muted); }
.wait { display: flex; flex-direction: column; gap: var(--space-3); padding: var(--space-4); }
.fail { padding: var(--space-3) var(--space-4); }
.buttons { display: flex; flex-wrap: wrap; gap: var(--space-2); }
label { display: flex; flex-direction: column; gap: var(--space-1); font-weight: var(--weight-strong); }
label.check { flex-direction: row; align-items: center; gap: var(--space-3); min-height: var(--tap); font-weight: var(--weight-text); }
label.check input { width: 22px; height: 22px; } /* design-ok: a tick box has no shared look yet */
input[type="color"] { width: 72px; height: var(--control); padding: var(--space-1); border: var(--stroke-field); border-radius: var(--radius-control); background: var(--bg); } /* design-ok: a colour picker has no shared look yet */
textarea { resize: vertical; }
table { width: 100%; border-collapse: collapse; }
th, td { padding: var(--space-2) var(--space-3) var(--space-2) 0; border-bottom: var(--stroke); text-align: left; vertical-align: top; overflow-wrap: anywhere; }
pre.all { -webkit-user-select: all; user-select: all; cursor: copy; }
pre { max-width: 100%; margin: 0; padding: var(--space-3); overflow: auto; border: var(--stroke); border-radius: var(--radius-control); background: var(--panel); font-size: var(--size-small); white-space: pre-wrap; overflow-wrap: anywhere; }
.samples { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: var(--space-4); }
.samples img { display: block; width: 100%; height: 150px; object-fit: contain; object-position: left top; border: var(--stroke); border-radius: var(--radius-control); background: var(--panel); }
figcaption { color: var(--muted); font-size: var(--size-small); }
/* The page People: its table is a list of cards on a phone. */
.people form { display: inline-flex; flex-wrap: wrap; align-items: end; gap: var(--space-2); margin: 0 var(--space-2) var(--space-2) 0; }
.people form label { flex: 1 1 220px; }
.people form select { width: auto; }
.people tr { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); padding: var(--space-3) 0; border-bottom: var(--stroke); }
.people td { flex: 1 1 260px; min-width: 0; padding: 0; border: 0; }
.people table.history td { flex: 0 1 auto; color: var(--muted); font-size: var(--size-small); }
.people .unsure { border-width: var(--space-1); }
.people blockquote { margin: var(--space-2) 0; padding-left: var(--space-3); border-left: var(--space-1) solid var(--line); white-space: pre-line; overflow-wrap: anywhere; }
/* All apps in one table (T150): wide on a computer, a list of cards on a phone. */
.page.wide { max-width: calc(var(--width-wide) + 2 * var(--space-4)); }
.waits { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr)); gap: var(--space-4); }
.find { display: flex; flex-wrap: wrap; align-items: end; gap: var(--space-2); }
.find label { flex: 1 1 260px; }
.apps { font-size: var(--size-small); }
.apps span { display: block; color: var(--muted); }
.apps tbody th { min-width: 150px; font-weight: var(--weight-text); }
.apps tbody th a { font-size: var(--size-body); font-weight: var(--weight-strong); }
.apps td > span:first-child { color: var(--text); }
@media (max-width: 860px) {
  .apps, .apps tbody, .apps tr, .apps th, .apps td { display: block; }
  .apps thead { display: none; }
  .apps tr { padding: var(--space-3) 0; border-bottom: var(--stroke); }
  .apps tbody th, .apps td { padding: var(--space-1) 0; border: 0; }
  .apps tbody th a { display: inline-flex; align-items: center; min-height: var(--tap); }
  .apps td::before { content: attr(data-label); display: block; color: var(--muted); font-weight: var(--weight-strong); }
}
details > summary { min-height: var(--tap); padding: var(--space-2) 0; color: var(--link); cursor: pointer; }
`;

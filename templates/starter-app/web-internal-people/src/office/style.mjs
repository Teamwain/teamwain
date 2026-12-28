// The look of the office (T103a, #1203): one column that reads well on a phone. Colours and sizes only from brand/theme.css (served as /theme.css behind the lock).
export const STYLE_PATH = '/office.css';

export const STYLE = `*, *::before { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 400 var(--size-body)/1.5 var(--font-text); }
a { color: var(--link); }
:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
h1, h2, h3, p, form, ul, figure { margin: 0; }
h1 { font-size: var(--size-title); font-weight: 600; line-height: 1.2; }
h2 { font-size: var(--size-section); font-weight: 600; }
h3 { font-size: var(--size-body); font-weight: 600; }
p, small, .soft { color: var(--muted); }
strong { color: var(--text); font-weight: 600; }
.page { display: flex; flex-direction: column; gap: var(--space-6); max-width: 720px; margin: 0 auto; padding: var(--space-5) var(--space-4) var(--space-7); }
.top { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); }
.top .brand { display: flex; align-items: center; gap: var(--space-2); min-height: var(--tap); color: var(--text); font-size: var(--size-card); font-weight: 600; text-decoration: none; }
.top img { display: block; height: 32px; max-width: 160px; object-fit: contain; }
nav { display: flex; flex-wrap: wrap; gap: var(--space-2); }
nav a { display: inline-flex; align-items: center; min-height: var(--tap); padding: 0 var(--space-3); border-radius: var(--radius-control); color: var(--muted); text-decoration: none; }
nav a:hover { background: var(--raised); }
nav a[aria-current] { background: var(--raised); color: var(--text); font-weight: 600; }
main { display: flex; flex-direction: column; gap: var(--space-6); }
.head, section, .stack { display: flex; flex-direction: column; gap: var(--space-3); }
.tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: var(--space-3); padding: 0; list-style: none; }
.tile { display: flex; align-items: center; gap: var(--space-4); min-height: 88px; padding: var(--space-4); border: 1px solid var(--line); border-radius: var(--radius-card); color: var(--text); text-decoration: none; }
.tile:hover { background: var(--panel); }
.tile span { display: block; color: var(--muted); }
.icon { flex: none; display: grid; place-items: center; width: 48px; height: 48px; border-radius: var(--radius-control); background: var(--raised); color: var(--link); font-size: var(--size-card); font-weight: 600; }
.rows { padding: 0; list-style: none; border-top: 1px solid var(--line); }
.rows > li { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-2) var(--space-4); padding: var(--space-3) 0; border-bottom: 1px solid var(--line); }
.rows a.go { flex: 1 1 auto; display: flex; align-items: center; gap: var(--space-3); min-height: var(--tap); color: var(--text); text-decoration: none; }
.rows span { display: block; color: var(--muted); }
.dot { flex: none; display: inline-block; width: 10px; height: 10px; border-radius: 50%; background: var(--field-line); }
.dot.ok { background: var(--ok); }
.dot.bad { background: var(--error); }
.wait { display: flex; flex-direction: column; gap: var(--space-3); padding: var(--space-4); border: 1px solid var(--wait-line); border-radius: var(--radius-card); background: var(--wait-bg); }
.fail { padding: var(--space-3) var(--space-4); border: 1px solid var(--error); border-radius: var(--radius-card); color: var(--text); }
.buttons { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.btn { display: inline-flex; align-items: center; justify-content: center; min-height: var(--tap); padding: 0 var(--space-4); border: 1px solid var(--field-line); border-radius: var(--radius-control); background: var(--bg); color: var(--text); font: 600 var(--size-body)/1.3 var(--font-text); text-decoration: none; cursor: pointer; }
.btn:hover { background: var(--raised); }
.btn.main { border-color: var(--accent); background: var(--accent); color: var(--on-accent); }
.btn[aria-pressed="true"] { border-color: var(--link); background: var(--raised); }
label { display: flex; flex-direction: column; gap: var(--space-1); font-weight: 600; }
label.check { flex-direction: row; align-items: center; gap: var(--space-3); min-height: var(--tap); font-weight: 400; }
label.check input { width: 22px; height: 22px; }
input[type="text"], input[type="url"], input[type="email"], input[type="number"], input[type="password"], input[type="file"], textarea, select { width: 100%; min-height: var(--tap); padding: var(--space-2) var(--space-3); border: 1px solid var(--field-line); border-radius: var(--radius-field); background: var(--bg); color: var(--text); font: 400 var(--size-input)/1.4 var(--font-text); }
input[type="color"] { width: 72px; height: var(--tap); padding: 2px; border: 1px solid var(--field-line); border-radius: var(--radius-field); background: var(--bg); }
textarea { min-height: 120px; resize: vertical; }
table { width: 100%; border-collapse: collapse; }
th, td { padding: var(--space-2) var(--space-3) var(--space-2) 0; border-bottom: 1px solid var(--line); text-align: left; vertical-align: top; overflow-wrap: anywhere; }
pre.all { -webkit-user-select: all; user-select: all; cursor: copy; }
pre { max-width: 100%; margin: 0; padding: var(--space-3); overflow: auto; border: 1px solid var(--line); border-radius: var(--radius-field); background: var(--panel); font-size: var(--size-small); white-space: pre-wrap; overflow-wrap: anywhere; }
.samples { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: var(--space-4); }
.samples img { display: block; width: 100%; height: 150px; object-fit: contain; object-position: left top; border: 1px solid var(--line); border-radius: var(--radius-control); background: var(--panel); }
figcaption { color: var(--muted); font-size: var(--size-small); }
/* The page People: its table is a list of cards on a phone. */
.people form { display: inline-flex; flex-wrap: wrap; align-items: end; gap: var(--space-2); margin: 0 var(--space-2) var(--space-2) 0; }
.people form label { flex: 1 1 220px; }
.people form select { width: auto; }
.people tr { display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); padding: var(--space-3) 0; border-bottom: 1px solid var(--line); }
.people td { flex: 1 1 220px; min-width: 0; padding: 0; border: 0; }
.people table.history td { flex: 0 1 auto; color: var(--muted); font-size: var(--size-small); }
.people .error { padding: var(--space-3) var(--space-4); border: 1px solid var(--error); border-radius: var(--radius-card); color: var(--text); }
.people .unsure { border-width: 3px; }
.people .next { padding: var(--space-4); border: 1px solid var(--wait-line); border-radius: var(--radius-card); background: var(--wait-bg); }
.people blockquote { margin: var(--space-2) 0; padding-left: var(--space-3); border-left: 3px solid var(--line); white-space: pre-line; overflow-wrap: anywhere; }
details > summary { min-height: var(--tap); padding: var(--space-2) 0; color: var(--link); cursor: pointer; }
`;

// Shared dark-minimal UI shell used by all four apps.
const NAV = [
  ['Repos', 4000],
  ['Drive', 4001],
  ['Docs', 4002],
  ['Photos', 4003],
];

const CSS = `
* { box-sizing: border-box; margin: 0; padding: 0; }
:root {
  --bg: #0e1116; --panel: #151b23; --panel2: #1b232e; --border: #27303d;
  --text: #e6edf3; --muted: #8b949e; --accent: #4f8cff; --danger: #f85149;
  --green: #3fb950; --radius: 14px;
}
html, body { height: 100%; }
body {
  background: var(--bg); color: var(--text);
  font: 15px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
header.topbar {
  display: flex; align-items: center; gap: 18px;
  padding: 14px 26px; border-bottom: 1px solid var(--border);
  position: sticky; top: 0; background: rgba(14,17,22,.92); backdrop-filter: blur(8px); z-index: 50;
}
header.topbar .brand { font-weight: 700; font-size: 16px; color: var(--text); }
header.topbar nav { display: flex; gap: 4px; margin-left: auto; }
header.topbar nav a {
  color: var(--muted); padding: 5px 12px; border-radius: 8px; font-size: 13.5px;
}
header.topbar nav a:hover { color: var(--text); background: var(--panel2); text-decoration: none; }
header.topbar nav a.active { color: var(--text); background: var(--panel2); }
main { max-width: 1200px; margin: 0 auto; padding: 30px 26px 80px; }
h1 { font-size: 22px; margin-bottom: 4px; }
.sub { color: var(--muted); font-size: 13.5px; margin-bottom: 24px; }
.grid {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
  gap: 18px;
}
.card {
  background: var(--panel); border: 1px solid var(--border); border-radius: var(--radius);
  padding: 18px; cursor: pointer; position: relative;
  transition: transform .15s ease, box-shadow .15s ease, border-color .15s ease;
  display: block; color: var(--text); overflow: hidden;
}
.card:hover {
  transform: translateY(-5px); border-color: #3a4655;
  box-shadow: 0 14px 34px rgba(0,0,0,.45); text-decoration: none;
}
.card .icon { font-size: 26px; margin-bottom: 8px; display: block; }
.tag { display: inline-block; font-size: 10.5px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; color: var(--muted); background: var(--panel2); border: 1px solid var(--border); border-radius: 6px; padding: 2px 7px; margin-bottom: 8px; }
.card .name { font-weight: 600; font-size: 15px; word-break: break-word; }
.card .meta { color: var(--muted); font-size: 12.5px; margin-top: 6px; }
.card .peek {
  margin-top: 10px; padding: 10px; background: var(--bg); border-radius: 8px;
  font-size: 12px; color: var(--muted); font-family: ui-monospace, monospace;
  white-space: pre-wrap; word-break: break-word; max-height: 96px; overflow: hidden;
}
button, .btn {
  background: var(--panel2); color: var(--text); border: 1px solid var(--border);
  border-radius: 8px; padding: 7px 14px; font-size: 13.5px; cursor: pointer;
  font-family: inherit; transition: background .12s, border-color .12s;
}
button:hover, .btn:hover { background: #232d3a; border-color: #3a4655; text-decoration: none; }
button.primary, .btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600; }
button.primary:hover, .btn.primary:hover { background: #3d7bf0; }
button.danger:hover { border-color: var(--danger); color: var(--danger); }
input[type=text], input[type=search] {
  background: var(--bg); border: 1px solid var(--border); border-radius: 8px;
  color: var(--text); padding: 7px 12px; font-size: 14px; font-family: inherit; outline: none;
}
input[type=text]:focus { border-color: var(--accent); }
.toolbar { display: flex; gap: 10px; align-items: center; margin-bottom: 22px; flex-wrap: wrap; }
.empty { color: var(--muted); text-align: center; padding: 70px 0; font-size: 14.5px; }
table.list { width: 100%; border-collapse: collapse; background: var(--panel); border: 1px solid var(--border); border-radius: var(--radius); overflow: hidden; }
table.list th { text-align: left; color: var(--muted); font-size: 12px; font-weight: 500; padding: 10px 16px; border-bottom: 1px solid var(--border); text-transform: uppercase; letter-spacing: .04em; }
table.list td { padding: 11px 16px; border-bottom: 1px solid var(--border); font-size: 14px; }
table.list tr:last-child td { border-bottom: none; }
table.list tr:hover td { background: var(--panel2); }
pre.code {
  background: var(--panel); border: 1px solid var(--border); border-radius: var(--radius);
  padding: 18px; overflow-x: auto; font: 13px/1.55 ui-monospace, "SF Mono", Menlo, monospace;
  tab-size: 4;
}
.crumbs { color: var(--muted); font-size: 14px; margin-bottom: 18px; }
.crumbs a { color: var(--muted); } .crumbs a:hover { color: var(--text); }
.badge { font-size: 11px; padding: 2px 8px; border-radius: 20px; background: var(--panel2); color: var(--muted); border: 1px solid var(--border); }
.del-x {
  position: absolute; top: 8px; right: 8px; width: 24px; height: 24px; line-height: 22px;
  text-align: center; border-radius: 6px; background: rgba(0,0,0,.55); color: var(--muted);
  font-size: 13px; opacity: 0; transition: opacity .12s; z-index: 5; border: none; padding: 0;
}
.card:hover .del-x { opacity: 1; }
.del-x:hover { color: var(--danger); background: rgba(0,0,0,.8); }
`;

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function ago(ts) {
  const s = Math.floor(Date.now() / 1000 - ts);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  if (s < 86400 * 30) return Math.floor(s / 86400) + 'd ago';
  return new Date(ts * 1000).toLocaleDateString();
}

function fmtSize(n) {
  if (n < 1024) return n + ' B';
  if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
  return (n / 1073741824).toFixed(2) + ' GB';
}

// Light theme: overrides the dark defaults when page() gets theme: 'light'.
const LIGHT_CSS = `
:root {
  --bg: #f6f8fa; --panel: #ffffff; --panel2: #eef1f5; --border: #d0d7de;
  --text: #1f2328; --muted: #656d76; --accent: #0969da; --danger: #cf222e;
  --green: #1a7f37;
}
header.topbar { background: rgba(246,248,250,.92); }
.card:hover { border-color: #b6c2cf; box-shadow: 0 12px 28px rgba(31,35,40,.12); }
button:hover, .btn:hover { background: #e4e9ef; border-color: #b6c2cf; }
.del-x { background: rgba(255,255,255,.85); border: 1px solid var(--border); }
.del-x:hover { background: #fff; }
`;

function page({ title, app, body, extraCss = '', extraJs = '', theme = 'dark' }) {
  const nav = NAV.map(([label, port]) =>
    `<a href="http://localhost:${port}/" class="${label === app ? 'active' : ''}">${label}</a>`).join('');
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>${CSS}${theme === 'light' ? LIGHT_CSS : ''}${extraCss}</style>
</head><body>
<header class="topbar">
  <span class="brand">${esc(app)}</span>
  <nav>${nav}</nav>
</header>
<main>${body}</main>
<script>${extraJs}</script>
</body></html>`;
}

// multer gives originalname in latin1; recover utf8 names.
function fixName(name) {
  try { return Buffer.from(name, 'latin1').toString('utf8'); } catch { return name; }
}

function safeName(name) {
  const base = require('path').basename(fixName(name)).replace(/[\0/\\:*?"<>|]/g, '_').trim();
  return base === '' || base === '.' || base === '..' ? '_file' : base;
}

module.exports = { page, esc, ago, fmtSize, safeName, fixName };

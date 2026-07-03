// githost — minimal personal GitHub clone. Port 4000. Localhost only.
// Every commit made through this app is mirrored to a GitHub backup repo (see backup.js).
// Optional code runner: start with ENABLE_RUNNER=1 to allow running .js/.py/.sh files. Off by default.
const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const { page, esc, ago, fmtSize, safeName } = require('../lib/ui');
const backup = require('./backup');

const PORT = 4000;
const ROOT = path.join(__dirname, '..', 'data', 'repos');
const TMP = path.join(__dirname, '..', 'data', 'tmp');
fs.mkdirSync(ROOT, { recursive: true });
fs.mkdirSync(TMP, { recursive: true });

const RUNNER_ON = process.env.ENABLE_RUNNER === '1';
const RUNNERS = { '.js': ['node'], '.mjs': ['node'], '.py': ['python3'], '.sh': ['bash'] };

const upload = multer({ dest: TMP, limits: { fileSize: 200 * 1024 * 1024 } });
const app = express();
app.use(express.urlencoded({ extended: true, limit: '20mb' }));

const eu = encodeURIComponent;

// Any human name is fine — just nothing that can escape the repos directory.
function checkRepoName(name) {
  if (typeof name !== 'string') return false;
  if (!name.length || name.length > 80) return false;
  if (name === '.' || name === '..' || name.startsWith('.')) return false;
  if (/[/\\\x00-\x1f]/.test(name)) return false;
  if (name.trim() !== name) return false;
  return true;
}

function repoDir(name) {
  if (!checkRepoName(name)) throw new Error('bad repo name');
  const dir = path.join(ROOT, name);
  if (!fs.existsSync(path.join(dir, '.git'))) throw new Error('repo not found');
  return dir;
}

// Resolve a user-supplied file path safely inside a repo (never .git, never escapes).
function safeFilePath(dir, file) {
  const rel = path.normalize(String(file)).replace(/^[/\\]+/, '');
  const parts = rel.split(/[/\\]/);
  if (parts.includes('..') || parts[0] === '.git' || rel === '' || /[\x00]/.test(rel)) throw new Error('bad path');
  const full = path.join(dir, rel);
  if (!full.startsWith(dir + path.sep)) throw new Error('bad path');
  return { rel: parts.join('/'), full };
}

function git(dir, args) {
  return new Promise((resolve, reject) => {
    execFile('git', ['-c', 'user.name=Dovid', '-c', 'user.email=dovid@localhost', ...args],
      { cwd: dir, maxBuffer: 20 * 1024 * 1024 },
      (err, stdout, stderr) => err ? reject(new Error((stderr || err.message).trim())) : resolve(stdout));
  });
}

function isText(buf) {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return false;
  return true;
}

const wrap = fn => async (req, res) => { try { await fn(req, res); } catch (e) {
  res.status(400).send(page({ title: 'Error', app: 'Repos', body: `<div class="empty">${esc(e.message)}<br><br><a href="/">back to repositories</a></div>` }));
} };

function repoUrl(name, ...rest) {
  return '/repo/' + eu(name) + (rest.length ? '/' + rest.join('/') : '');
}
function fileUrl(name, kind, rel) {
  return repoUrl(name) + '/' + kind + '/' + rel.split('/').map(eu).join('/');
}

// ---------- Home: repositories ----------
app.get('/', wrap(async (req, res) => {
  const names = fs.readdirSync(ROOT).filter(n => {
    try { return fs.statSync(path.join(ROOT, n, '.git')).isDirectory(); } catch { return false; }
  }).sort((a, b) => a.localeCompare(b));

  const cards = [];
  for (const name of names) {
    const dir = path.join(ROOT, name);
    let files = 0, last = null;
    try { files = (await git(dir, ['ls-files'])).split('\n').filter(Boolean).length; } catch {}
    try {
      const out = (await git(dir, ['log', '-1', '--format=%s%x00%ct'])).trim();
      if (out) { const [s, t] = out.split('\0'); last = { s, t: +t }; }
    } catch {}
    cards.push(`<a class="card" href="${repoUrl(name)}">
      <div class="name">${esc(name)}</div>
      <div class="meta">${files} file${files === 1 ? '' : 's'}${last ? ` · updated ${ago(last.t)}` : ' · empty'}</div>
      ${last ? `<div class="peek">${esc(last.s)}</div>` : ''}
    </a>`);
  }

  const bk = backup.status();
  res.send(page({
    title: 'Repositories', app: 'Repos',
    body: `
      <h1>Repositories</h1>
      <div class="sub">Your local code, versioned with real git. Re-upload or edit a file to commit its changes.${bk.enabled ? ' Mirrored to GitHub after every change.' : ''}${bk.lastError ? ` <span style="color:var(--danger)">Backup error: ${esc(bk.lastError)}</span>` : ''}</div>
      <div class="toolbar">
        <form method="post" action="/repos" style="display:flex;gap:10px">
          <input type="text" name="name" placeholder="new repo name" required maxlength="80">
          <button class="primary" type="submit">New repository</button>
        </form>
      </div>
      ${cards.length ? `<div class="grid">${cards.join('')}</div>` : '<div class="empty">No repositories yet — create your first one above.</div>'}`,
  }));
}));

app.post('/repos', wrap(async (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!checkRepoName(name)) throw new Error('Repo name cannot contain slashes, start with a dot, or exceed 80 characters.');
  const dir = path.join(ROOT, name);
  if (fs.existsSync(dir)) throw new Error('A repo with that name already exists.');
  fs.mkdirSync(dir);
  await git(dir, ['init', '-b', 'main']);
  res.redirect(repoUrl(name));
}));

app.post('/repo/:name/delete', wrap(async (req, res) => {
  const name = req.params.name;
  const dir = repoDir(name);
  fs.rmSync(dir, { recursive: true, force: true });
  backup.syncRepo(name, 'Delete repo ' + name);
  res.redirect('/');
}));

// ---------- Repo view ----------
app.get('/repo/:name', wrap(async (req, res) => {
  const name = req.params.name;
  const dir = repoDir(name);
  const files = (await git(dir, ['ls-files'])).split('\n').filter(Boolean);

  const rows = [];
  for (const f of files) {
    let size = 0, last = null;
    try { size = fs.statSync(path.join(dir, f)).size; } catch {}
    try {
      const out = (await git(dir, ['log', '-1', '--format=%s%x00%ct', '--', f])).trim();
      if (out) { const [s, t] = out.split('\0'); last = { s, t: +t }; }
    } catch {}
    rows.push(`<tr>
      <td><a href="${fileUrl(name, 'f', f)}">${esc(f)}</a></td>
      <td style="color:var(--muted)">${last ? esc(last.s) : ''}</td>
      <td style="color:var(--muted);white-space:nowrap">${last ? ago(last.t) : ''}</td>
      <td style="color:var(--muted);white-space:nowrap">${fmtSize(size)}</td>
      <td style="text-align:right;white-space:nowrap">
        <form method="post" action="${repoUrl(name, 'delete-file')}" style="display:inline" onsubmit="return confirm('Delete ${esc(f)}? (kept in history)')">
          <input type="hidden" name="file" value="${esc(f)}">
          <button class="danger" style="padding:3px 10px;font-size:12px">delete</button>
        </form>
      </td>
    </tr>`);
  }

  res.send(page({
    title: name, app: 'Repos',
    body: `
      <div class="crumbs"><a href="/">Repositories</a> / <b style="color:var(--text)">${esc(name)}</b></div>
      <div class="toolbar">
        <a class="btn primary" href="${repoUrl(name, 'new')}">New file</a>
        <form method="post" action="${repoUrl(name, 'upload')}" enctype="multipart/form-data" style="display:flex;gap:10px;align-items:center">
          <input type="file" name="files" multiple required style="color:var(--muted);font-size:13px">
          <button type="submit">Upload / update files</button>
        </form>
        <a class="btn" href="${repoUrl(name, 'history')}">History</a>
        <form method="post" action="${repoUrl(name, 'delete')}" onsubmit="return confirm('Delete repo ${esc(name)} and ALL its history?')" style="margin-left:auto">
          <button class="danger">Delete repo</button>
        </form>
      </div>
      ${rows.length
        ? `<table class="list"><tr><th>File</th><th>Last commit</th><th>When</th><th>Size</th><th></th></tr>${rows.join('')}</table>`
        : '<div class="empty">Empty repo — create a file or upload some above.<br>Re-uploading a file with the same name commits an update to it.</div>'}`,
  }));
}));

app.post('/repo/:name/upload', upload.array('files'), wrap(async (req, res) => {
  const name = req.params.name;
  const dir = repoDir(name);
  const names = [];
  for (const f of req.files || []) {
    const clean = safeName(f.originalname);
    fs.copyFileSync(f.path, path.join(dir, clean));
    fs.unlinkSync(f.path);
    names.push(clean);
  }
  if (!names.length) throw new Error('No files received.');
  await commitAll(dir, name);
  res.redirect(repoUrl(name));
}));

async function commitAll(dir, name, fallbackMsg) {
  await git(dir, ['add', '-A']);
  const status = (await git(dir, ['status', '--porcelain'])).trim();
  if (!status) return false;
  const changed = status.split('\n').map(l => l.slice(3).replace(/^"|"$/g, '')).join(', ');
  const msg = (fallbackMsg || `Update ${changed}`).slice(0, 200);
  await git(dir, ['commit', '-m', msg]);
  backup.syncRepo(name, `${name}: ${msg}`);
  return true;
}

// ---------- New / edit files in the browser ----------
function editorPage(name, { file = '', content = '', isNew = true } = {}) {
  return page({
    title: (isNew ? 'New file' : file) + ' — ' + name, app: 'Repos',
    extraCss: `
      #content { width: 100%; min-height: 62vh; background: var(--panel); color: var(--text);
        border: 1px solid var(--border); border-radius: var(--radius); padding: 16px;
        font: 13.5px/1.55 ui-monospace, "SF Mono", Menlo, monospace; outline: none; resize: vertical; tab-size: 4; }
      #content:focus { border-color: var(--accent); }
      #filename { font-family: ui-monospace, monospace; min-width: 320px; }
    `,
    body: `
      <div class="crumbs"><a href="/">Repositories</a> / <a href="${repoUrl(name)}">${esc(name)}</a> / <b style="color:var(--text)">${isNew ? 'new file' : esc(file)}</b></div>
      <form method="post" action="${repoUrl(name, 'save')}">
        <div class="toolbar">
          <input type="text" id="filename" name="file" placeholder="filename.py" required value="${esc(file)}" ${isNew ? '' : 'readonly style="opacity:.7"'}>
          <button class="primary" type="submit">${isNew ? 'Create & commit' : 'Save & commit'}</button>
          <a class="btn" href="${isNew ? repoUrl(name) : fileUrl(name, 'f', file)}">Cancel</a>
        </div>
        <textarea id="content" name="content" spellcheck="false" placeholder="Paste or write your code here...">${esc(content)}</textarea>
      </form>
      <script>
        const ta = document.getElementById('content');
        ta.addEventListener('keydown', ev => {
          if (ev.key === 'Tab') { ev.preventDefault();
            const s = ta.selectionStart, e = ta.selectionEnd;
            ta.value = ta.value.slice(0, s) + '    ' + ta.value.slice(e);
            ta.selectionStart = ta.selectionEnd = s + 4;
          }
        });
      </script>`,
  });
}

app.get('/repo/:name/new', wrap(async (req, res) => {
  const name = req.params.name;
  repoDir(name);
  res.send(editorPage(name, { isNew: true }));
}));

app.get('/repo/:name/edit/*file', wrap(async (req, res) => {
  const name = req.params.name;
  const dir = repoDir(name);
  const reqPath = Array.isArray(req.params.file) ? req.params.file.join('/') : req.params.file;
  const { rel, full } = safeFilePath(dir, reqPath);
  if (!fs.existsSync(full)) throw new Error('file not found');
  const buf = fs.readFileSync(full);
  if (!isText(buf)) throw new Error('cannot edit a binary file in the browser');
  res.send(editorPage(name, { file: rel, content: buf.toString('utf8'), isNew: false }));
}));

app.post('/repo/:name/save', wrap(async (req, res) => {
  const name = req.params.name;
  const dir = repoDir(name);
  const { rel, full } = safeFilePath(dir, String(req.body.file || '').trim());
  const existed = fs.existsSync(full);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, String(req.body.content ?? ''));
  await commitAll(dir, name, `${existed ? 'Update' : 'Create'} ${rel}`);
  res.redirect(fileUrl(name, 'f', rel));
}));

app.post('/repo/:name/delete-file', wrap(async (req, res) => {
  const name = req.params.name;
  const dir = repoDir(name);
  const { rel } = safeFilePath(dir, req.body.file);
  await git(dir, ['rm', '--', rel]);
  await git(dir, ['commit', '-m', `Delete ${rel}`.slice(0, 200)]);
  backup.syncRepo(name, `${name}: Delete ${rel}`);
  res.redirect(repoUrl(name));
}));

// ---------- File view ----------
app.get('/repo/:name/f/*file', wrap(async (req, res) => {
  const name = req.params.name;
  const dir = repoDir(name);
  const reqPath = Array.isArray(req.params.file) ? req.params.file.join('/') : req.params.file;
  const { rel, full } = safeFilePath(dir, reqPath);
  if (!fs.existsSync(full)) throw new Error('file not found');
  const buf = fs.readFileSync(full);
  const text = isText(buf);
  const ext = path.extname(rel).toLowerCase();

  let bodyView, actions = `<a class="badge" href="${fileUrl(name, 'raw', rel)}" download>Download</a>`;
  if (text) {
    actions = `<a class="badge" href="${fileUrl(name, 'edit', rel)}">Edit</a> ` + actions;
    if (RUNNER_ON && RUNNERS[ext]) {
      actions += ` <form method="post" action="${repoUrl(name, 'run')}" style="display:inline"><input type="hidden" name="file" value="${esc(rel)}"><button class="badge" style="cursor:pointer">Run</button></form>`;
    }
    const content = buf.toString('utf8');
    const nums = content.split('\n').map((_, i) => i + 1).join('\n');
    bodyView = `<pre class="code" style="display:flex;gap:16px"><span style="color:var(--muted);text-align:right;user-select:none">${nums}</span><span style="flex:1">${esc(content)}</span></pre>`;
  } else if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'].includes(ext)) {
    bodyView = `<img src="${fileUrl(name, 'raw', rel)}" style="max-width:100%;border-radius:var(--radius);border:1px solid var(--border)">`;
  } else {
    bodyView = `<div class="empty">Binary file (${fmtSize(buf.length)}) — <a href="${fileUrl(name, 'raw', rel)}" download>download</a></div>`;
  }

  let history = '';
  try {
    const out = (await git(dir, ['log', '--follow', '--format=%h%x00%s%x00%ct', '--', rel])).trim();
    if (out) {
      history = out.split('\n').map(l => {
        const [h, s, t] = l.split('\0');
        return `<tr><td style="font-family:monospace"><a href="${repoUrl(name, 'commit', esc(h))}">${esc(h)}</a></td><td>${esc(s)}</td><td style="color:var(--muted);white-space:nowrap">${ago(+t)}</td></tr>`;
      }).join('');
      history = `<h1 style="font-size:16px;margin:26px 0 12px">File history</h1><table class="list"><tr><th>Commit</th><th>Message</th><th>When</th></tr>${history}</table>`;
    }
  } catch {}

  res.send(page({
    title: `${rel} — ${name}`, app: 'Repos',
    body: `
      <div class="crumbs"><a href="/">Repositories</a> / <a href="${repoUrl(name)}">${esc(name)}</a> / <b style="color:var(--text)">${esc(rel)}</b>
        &nbsp; ${actions}</div>
      ${bodyView}${history}`,
  }));
}));

app.get('/repo/:name/raw/*file', wrap(async (req, res) => {
  const dir = repoDir(req.params.name);
  const reqPath = Array.isArray(req.params.file) ? req.params.file.join('/') : req.params.file;
  const { full } = safeFilePath(dir, reqPath);
  if (!fs.existsSync(full)) throw new Error('file not found');
  res.sendFile(full);
}));

// ---------- Run code (OFF unless the service is started with ENABLE_RUNNER=1) ----------
app.post('/repo/:name/run', wrap(async (req, res) => {
  const name = req.params.name;
  const dir = repoDir(name);
  if (!RUNNER_ON) throw new Error('The code runner is disabled. Start the service with ENABLE_RUNNER=1 to allow running code from the browser.');
  const { rel, full } = safeFilePath(dir, req.body.file);
  const runner = RUNNERS[path.extname(rel).toLowerCase()];
  if (!runner || !fs.existsSync(full)) throw new Error('cannot run this file');
  const started = Date.now();
  const output = await new Promise(resolve => {
    execFile(runner[0], [...runner.slice(1), full], { cwd: dir, timeout: 30000, maxBuffer: 512 * 1024 },
      (err, stdout, stderr) => {
        let out = (stdout || '') + (stderr ? '\n--- stderr ---\n' + stderr : '');
        if (err && err.killed) out += '\n[killed: 30 second timeout]';
        else if (err && typeof err.code === 'number') out += `\n[exit code ${err.code}]`;
        resolve(out || '[no output]');
      });
  });
  res.send(page({
    title: `Run ${rel} — ${name}`, app: 'Repos',
    body: `
      <div class="crumbs"><a href="/">Repositories</a> / <a href="${repoUrl(name)}">${esc(name)}</a> / <a href="${fileUrl(name, 'f', rel)}">${esc(rel)}</a> / <b style="color:var(--text)">run</b>
        <span class="badge">${((Date.now() - started) / 1000).toFixed(1)}s</span></div>
      <pre class="code">${esc(output)}</pre>`,
  }));
}));

// ---------- History ----------
app.get('/repo/:name/history', wrap(async (req, res) => {
  const name = req.params.name;
  const dir = repoDir(name);
  let rows = '';
  try {
    const out = (await git(dir, ['log', '--format=%h%x00%s%x00%ct'])).trim();
    rows = out ? out.split('\n').map(l => {
      const [h, s, t] = l.split('\0');
      return `<tr><td style="font-family:monospace"><a href="${repoUrl(name, 'commit', esc(h))}">${esc(h)}</a></td><td>${esc(s)}</td><td style="color:var(--muted);white-space:nowrap">${ago(+t)}</td></tr>`;
    }).join('') : '';
  } catch {}
  res.send(page({
    title: `History — ${name}`, app: 'Repos',
    body: `
      <div class="crumbs"><a href="/">Repositories</a> / <a href="${repoUrl(name)}">${esc(name)}</a> / <b style="color:var(--text)">history</b></div>
      ${rows ? `<table class="list"><tr><th>Commit</th><th>Message</th><th>When</th></tr>${rows}</table>` : '<div class="empty">No commits yet.</div>'}`,
  }));
}));

app.get('/repo/:name/commit/:hash', wrap(async (req, res) => {
  const name = req.params.name;
  const dir = repoDir(name);
  const hash = req.params.hash;
  if (!/^[0-9a-f]{6,40}$/.test(hash)) throw new Error('bad hash');
  const out = await git(dir, ['show', '--stat', '--patch', '--format=%H%n%ad%n%s', hash]);
  const colored = esc(out).split('\n').map(l => {
    if (l.startsWith('+') && !l.startsWith('+++')) return `<span style="color:var(--green)">${l}</span>`;
    if (l.startsWith('-') && !l.startsWith('---')) return `<span style="color:var(--danger)">${l}</span>`;
    if (l.startsWith('@@')) return `<span style="color:var(--accent)">${l}</span>`;
    return l;
  }).join('\n');
  res.send(page({
    title: `Commit ${hash} — ${name}`, app: 'Repos',
    body: `
      <div class="crumbs"><a href="/">Repositories</a> / <a href="${repoUrl(name)}">${esc(name)}</a> / <b style="color:var(--text)">${esc(hash)}</b></div>
      <pre class="code">${colored}</pre>`,
  }));
}));

backup.syncAll();
app.listen(PORT, '127.0.0.1', () => console.log(`githost on http://127.0.0.1:${PORT}${RUNNER_ON ? ' (RUNNER ENABLED)' : ''}${backup.enabled ? ' (backup on)' : ''}`));

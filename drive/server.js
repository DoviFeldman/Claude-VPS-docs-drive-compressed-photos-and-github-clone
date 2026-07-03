// drive — minimal personal Google Drive clone. Port 3001. Localhost only.
const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { page, esc, safeName } = require('../lib/ui');

const PORT = 4001;
const ROOT = path.join(__dirname, '..', 'data', 'drive');
const TMP = path.join(__dirname, '..', 'data', 'tmp');
fs.mkdirSync(ROOT, { recursive: true });
fs.mkdirSync(TMP, { recursive: true });

const upload = multer({ dest: TMP, limits: { fileSize: 2 * 1024 * 1024 * 1024 } });
const app = express();
app.use(express.json());

const IMG = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.ico', '.avif'];
const VID = ['.mp4', '.webm', '.mov', '.mkv', '.avi', '.m4v'];
const AUD = ['.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac'];
const TXT = ['.txt', '.md', '.js', '.mjs', '.ts', '.jsx', '.tsx', '.py', '.json', '.html', '.htm', '.css',
  '.csv', '.tsv', '.log', '.sh', '.bash', '.yml', '.yaml', '.xml', '.toml', '.ini', '.cfg', '.conf',
  '.c', '.h', '.cpp', '.hpp', '.java', '.rb', '.go', '.rs', '.php', '.sql', '.env', '.gitignore', '.lua', '.swift', '.kt'];

function kindOf(name) {
  const e = path.extname(name).toLowerCase();
  if (IMG.includes(e)) return 'image';
  if (VID.includes(e)) return 'video';
  if (AUD.includes(e)) return 'audio';
  if (e === '.pdf') return 'pdf';
  if (TXT.includes(e)) return 'text';
  return 'other';
}

// Resolve a client path safely inside ROOT. '' means the root itself.
function safe(p) {
  const rel = path.normalize(String(p || '')).replace(/^[/\\]+/, '').replace(/[/\\]+$/, '');
  if (rel === '.' || rel === '') return { rel: '', full: ROOT };
  if (rel.split(/[/\\]/).includes('..')) throw new Error('bad path');
  const full = path.join(ROOT, rel);
  if (!full.startsWith(ROOT + path.sep)) throw new Error('bad path');
  return { rel: rel.split(path.sep).join('/'), full };
}

function isTextBuf(buf) {
  const n = Math.min(buf.length, 4000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return false;
  return true;
}

const wrap = fn => async (req, res) => { try { await fn(req, res); } catch (e) { res.status(400).json({ error: e.message }); } };

app.get('/api/list', wrap((req, res) => {
  const { rel, full } = safe(req.query.p);
  if (!fs.existsSync(full) || !fs.statSync(full).isDirectory()) throw new Error('folder not found');
  const entries = fs.readdirSync(full, { withFileTypes: true })
    .filter(d => !d.name.startsWith('.'))
    .map(d => {
      const fp = path.join(full, d.name);
      let st; try { st = fs.statSync(fp); } catch { return null; }
      const e = { name: d.name, dir: d.isDirectory(), size: st.size, mtime: st.mtimeMs };
      if (e.dir) {
        e.kind = 'folder';
        try {
          const kids = fs.readdirSync(fp).filter(k => !k.startsWith('.'));
          e.count = kids.length;
          e.peek = kids.slice(0, 5);
        } catch { e.count = 0; e.peek = []; }
      } else {
        e.kind = kindOf(d.name);
        if (e.kind === 'text' && st.size > 0 && st.size < 512 * 1024) {
          try {
            const fd = fs.openSync(fp, 'r');
            const buf = Buffer.alloc(Math.min(st.size, 400));
            fs.readSync(fd, buf, 0, buf.length, 0);
            fs.closeSync(fd);
            if (isTextBuf(buf)) e.peek = buf.toString('utf8').slice(0, 220);
          } catch {}
        }
      }
      return e;
    })
    .filter(Boolean)
    .sort((a, b) => (b.dir - a.dir) || a.name.localeCompare(b.name));
  res.json({ path: rel, entries });
}));

app.post('/api/upload', upload.array('files'), wrap((req, res) => {
  const { full } = safe(req.query.p);
  if (!fs.existsSync(full)) throw new Error('folder not found');
  for (const f of req.files || []) {
    fs.copyFileSync(f.path, path.join(full, safeName(f.originalname)));
    fs.unlinkSync(f.path);
  }
  res.json({ ok: true });
}));

app.post('/api/mkdir', wrap((req, res) => {
  const { full } = safe(req.body.p);
  const name = safeName(req.body.name || '');
  fs.mkdirSync(path.join(full, name), { recursive: true });
  res.json({ ok: true });
}));

app.post('/api/delete', wrap((req, res) => {
  const { rel, full } = safe(req.body.p);
  if (rel === '') throw new Error('cannot delete root');
  fs.rmSync(full, { recursive: true, force: true });
  res.json({ ok: true });
}));

app.get('/raw/*file', wrap((req, res) => {
  const reqPath = Array.isArray(req.params.file) ? req.params.file.join('/') : req.params.file;
  const { full } = safe(reqPath);
  if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) throw new Error('not found');
  res.sendFile(full);
}));

// ---------- UI ----------
const JS = `
const $ = s => document.querySelector(s);
function cur() { return decodeURIComponent(location.hash.slice(1)); }
function fmtSize(n){ if(n<1024)return n+' B'; if(n<1048576)return (n/1024).toFixed(1)+' KB'; if(n<1073741824)return (n/1048576).toFixed(1)+' MB'; return (n/1073741824).toFixed(2)+' GB'; }
function esc(s){ return String(s).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function rawUrl(p){ return '/raw/' + p.split('/').map(encodeURIComponent).join('/'); }

async function load() {
  const p = cur();
  const r = await fetch('/api/list?p=' + encodeURIComponent(p));
  const data = await r.json();
  if (data.error) { $('#grid').innerHTML = '<div class="empty">' + esc(data.error) + '</div>'; return; }

  // breadcrumbs
  let crumbs = '<a href="#">My Drive</a>';
  let acc = '';
  for (const part of p ? p.split('/') : []) {
    acc = acc ? acc + '/' + part : part;
    crumbs += ' / <a href="#' + encodeURIComponent(acc) + '">' + esc(part) + '</a>';
  }
  $('#crumbs').innerHTML = crumbs;

  if (!data.entries.length) { $('#grid').className = ''; $('#grid').innerHTML = '<div class="empty">Empty folder — drop files here or use Upload.</div>'; return; }
  $('#grid').className = 'grid';
  $('#grid').innerHTML = data.entries.map(e => {
    const full = p ? p + '/' + e.name : e.name;
    let inner;
    if (e.dir) {
      const peek = e.peek.length ? '<div class="peek">' + e.peek.map(esc).join('\\n') + (e.count > 5 ? '\\n…' : '') + '</div>' : '';
      inner = '<div><span class="tag">Folder</span></div><div class="name">' + esc(e.name) + '</div><div class="meta">' + e.count + ' item' + (e.count===1?'':'s') + '</div>' + peek;
    } else if (e.kind === 'image') {
      inner = '<img loading="lazy" src="' + rawUrl(full) + '" style="width:100%;height:130px;object-fit:cover;border-radius:8px;background:var(--bg)">' +
        '<div class="name" style="margin-top:10px">' + esc(e.name) + '</div><div class="meta">' + fmtSize(e.size) + '</div>';
    } else {
      const peek = e.peek ? '<div class="peek">' + esc(e.peek) + '</div>' : '';
      const tag = e.name.includes('.') ? e.name.split('.').pop().slice(0, 6) : e.kind;
      inner = '<div><span class="tag">' + esc(tag) + '</span></div><div class="name">' + esc(e.name) + '</div><div class="meta">' + fmtSize(e.size) + '</div>' + peek;
    }
    return '<div class="card" data-path="' + esc(full) + '" data-dir="' + (e.dir?1:0) + '" data-kind="' + e.kind + '" data-size="' + e.size + '">' +
      '<button class="del-x" title="Delete">×</button>' + inner + '</div>';
  }).join('');
}

$('#grid').addEventListener('click', ev => {
  const del = ev.target.closest('.del-x');
  const card = ev.target.closest('.card');
  if (!card) return;
  const p = card.dataset.path;
  if (del) {
    if (confirm('Delete "' + p + '"?')) fetch('/api/delete', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({p}) }).then(load);
    return;
  }
  if (card.dataset.dir === '1') { location.hash = encodeURIComponent(p); return; }
  openViewer(p, card.dataset.kind, +card.dataset.size);
});

async function openViewer(p, kind, size) {
  const url = rawUrl(p);
  let inner;
  if (kind === 'image') inner = '<img src="' + url + '" style="max-width:100%;max-height:78vh;border-radius:10px">';
  else if (kind === 'video') inner = '<video src="' + url + '" controls autoplay style="max-width:100%;max-height:78vh;border-radius:10px"></video>';
  else if (kind === 'audio') inner = '<audio src="' + url + '" controls autoplay style="width:480px;max-width:90vw"></audio>';
  else if (kind === 'pdf') inner = '<iframe src="' + url + '" style="width:82vw;height:80vh;border:none;border-radius:10px;background:#fff"></iframe>';
  else if (kind === 'text' && size < 2*1048576) {
    const txt = await (await fetch(url)).text();
    inner = '<pre class="code" style="max-width:82vw;max-height:78vh;overflow:auto;text-align:left">' + esc(txt) + '</pre>';
  } else {
    inner = '<div style="padding:40px;text-align:center">No preview for this file type.<br><br><a class="btn" href="' + url + '" download>Download</a></div>';
  }
  $('#viewer-body').innerHTML = inner;
  $('#viewer-name').textContent = p.split('/').pop();
  $('#viewer-dl').href = url;
  $('#viewer').style.display = 'flex';
}
function closeViewer(){ $('#viewer').style.display = 'none'; $('#viewer-body').innerHTML = ''; }
$('#viewer').addEventListener('click', ev => { if (ev.target.id === 'viewer' || ev.target.id === 'viewer-close') closeViewer(); });
document.addEventListener('keydown', ev => { if (ev.key === 'Escape') closeViewer(); });

$('#upload-input').addEventListener('change', async ev => {
  const files = ev.target.files;
  if (!files.length) return;
  const fd = new FormData();
  for (const f of files) fd.append('files', f);
  $('#upload-btn').textContent = 'Uploading…';
  await fetch('/api/upload?p=' + encodeURIComponent(cur()), { method:'POST', body: fd });
  $('#upload-btn').textContent = 'Upload';
  ev.target.value = '';
  load();
});
$('#upload-btn').addEventListener('click', () => $('#upload-input').click());
$('#mkdir-btn').addEventListener('click', async () => {
  const name = prompt('Folder name:');
  if (!name) return;
  await fetch('/api/mkdir', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ p: cur(), name }) });
  load();
});

// drag & drop upload
document.body.addEventListener('dragover', ev => ev.preventDefault());
document.body.addEventListener('drop', async ev => {
  ev.preventDefault();
  if (!ev.dataTransfer.files.length) return;
  const fd = new FormData();
  for (const f of ev.dataTransfer.files) fd.append('files', f);
  await fetch('/api/upload?p=' + encodeURIComponent(cur()), { method:'POST', body: fd });
  load();
});

window.addEventListener('hashchange', load);
load();
`;

app.get('/', (req, res) => {
  res.send(page({
    title: 'Drive', app: 'Drive', theme: 'light',
    extraCss: `
      #viewer { display:none; position:fixed; inset:0; background:rgba(5,8,12,.88); z-index:100; align-items:center; justify-content:center; flex-direction:column; gap:14px; }
      #viewer-top { display:flex; gap:14px; align-items:center; color:var(--muted); }
      #viewer-close { cursor:pointer; font-size:22px; background:none; border:none; color:var(--muted); }
      #viewer-close:hover { color:var(--text); }
    `,
    body: `
      <div class="crumbs" id="crumbs">My Drive</div>
      <div class="toolbar">
        <button class="primary" id="upload-btn">Upload</button>
        <button id="mkdir-btn">+ New folder</button>
        <span class="sub" style="margin:0">single-click opens · drag &amp; drop to upload</span>
        <input type="file" id="upload-input" multiple style="display:none">
      </div>
      <div id="grid" class="grid"></div>
      <div id="viewer">
        <div id="viewer-top">
          <b id="viewer-name" style="color:var(--text)"></b>
          <a id="viewer-dl" class="badge" download>Download</a>
          <button id="viewer-close">×</button>
        </div>
        <div id="viewer-body"></div>
      </div>`,
    extraJs: JS,
  }));
});

app.listen(PORT, '127.0.0.1', () => console.log(`drive on http://127.0.0.1:${PORT}`));

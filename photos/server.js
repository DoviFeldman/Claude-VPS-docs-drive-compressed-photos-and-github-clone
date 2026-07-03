// photos — minimal personal Google Photos clone with background compression. Port 3003. Localhost only.
const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { page, fmtSize, safeName } = require('../lib/ui');

const PORT = 4003;
const BASE = path.join(__dirname, '..', 'data', 'photos');
const LIB = path.join(BASE, 'library');
const THUMBS = path.join(BASE, 'thumbs');
const TMP = path.join(__dirname, '..', 'data', 'tmp');
const META = path.join(BASE, 'meta.json');
for (const d of [LIB, THUMBS, TMP]) fs.mkdirSync(d, { recursive: true });

const upload = multer({ dest: TMP, limits: { fileSize: 4 * 1024 * 1024 * 1024 } });
const app = express();
app.use(express.json());

const IMG = ['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tiff', '.tif', '.heic', '.avif'];
const GIF = ['.gif'];
const VID = ['.mp4', '.mov', '.webm', '.mkv', '.avi', '.m4v', '.3gp', '.mts', '.wmv'];

// ---------- metadata ----------
let items = [];
try { items = JSON.parse(fs.readFileSync(META, 'utf8')); } catch { items = []; }
function saveMeta() { fs.writeFileSync(META, JSON.stringify(items, null, 1)); }

// ---------- ffmpeg helpers ----------
function run(cmd, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 8 * 1024 * 1024, timeout: timeoutMs || 0 },
      (err, stdout, stderr) => err ? reject(new Error((stderr || err.message).slice(-800))) : resolve(stdout));
  });
}
// nice -n 15: compression runs politely in the background on this small box
const ff = (args, timeoutMs) => run('nice', ['-n', '15', 'ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', ...args], timeoutMs);

// ---------- background compression queue ----------
let working = false;
async function pump() {
  if (working) return;
  const item = items.find(i => i.status === 'pending');
  if (!item) return;
  working = true;
  item.status = 'compressing';
  saveMeta();
  try {
    await compress(item);
  } catch (e) {
    // compression failed — keep the original as-is
    console.error(`compress failed for ${item.id}:`, e.message);
    try { finalizeOriginal(item); } catch (e2) { item.status = 'error'; item.error = e2.message; }
  }
  saveMeta();
  working = false;
  setImmediate(pump);
}

function origPath(item) { return path.join(LIB, `${item.id}_orig${item.origExt}`); }
function finalPath(item) { return path.join(LIB, `${item.id}${item.ext}`); }
function thumbPath(id) { return path.join(THUMBS, id + '.jpg'); }

// keep the original untouched (compression failed or didn't help)
function finalizeOriginal(item) {
  item.ext = item.origExt;
  fs.renameSync(origPath(item), finalPath(item));
  item.size = fs.statSync(finalPath(item)).size;
  item.status = 'done';
  item.compressed = false;
}

async function compress(item) {
  const orig = origPath(item);
  const origSize = fs.statSync(orig).size;
  item.origSize = origSize;
  let candidate = null; // { path, ext }

  if (item.type === 'video') {
    const out = path.join(LIB, `${item.id}.mp4`);
    // cap at 1080p-ish, h264 crf 28, aac audio — big wins on phone footage
    await ff(['-i', orig,
      '-vf', "scale='min(1920,iw)':-2",
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28',
      '-c:a', 'aac', '-b:a', '128k',
      '-movflags', '+faststart', out], 6 * 3600 * 1000);
    candidate = { path: out, ext: '.mp4' };
  } else if (GIF.includes(item.origExt)) {
    candidate = null; // leave gifs alone (re-encoding breaks animation)
  } else {
    const out = path.join(LIB, `${item.id}.jpg`);
    // cap long edge ~2400px, jpeg q4 (~85%)
    await ff(['-i', orig, '-vf', "scale='min(2400,iw)':-2", '-frames:v', '1', '-q:v', '4', out], 10 * 60 * 1000);
    candidate = { path: out, ext: '.jpg' };
  }

  if (candidate && fs.existsSync(candidate.path) && fs.statSync(candidate.path).size < origSize * 0.95) {
    item.ext = candidate.ext;
    item.size = fs.statSync(candidate.path).size;
    fs.unlinkSync(orig);
    item.compressed = true;
    item.status = 'done';
  } else {
    if (candidate && fs.existsSync(candidate.path) && candidate.path !== orig) fs.unlinkSync(candidate.path);
    finalizeOriginal(item);
  }

  // thumbnail from the final file
  const final = finalPath(item);
  try {
    if (item.type === 'video') {
      try {
        await ff(['-ss', '1', '-i', final, '-frames:v', '1', '-vf', "scale='min(480,iw)':-2", '-q:v', '5', thumbPath(item.id)], 5 * 60 * 1000);
      } catch {
        await ff(['-i', final, '-frames:v', '1', '-vf', "scale='min(480,iw)':-2", '-q:v', '5', thumbPath(item.id)], 5 * 60 * 1000);
      }
    } else {
      await ff(['-i', final, '-frames:v', '1', '-vf', "scale='min(480,iw)':-2", '-q:v', '5', thumbPath(item.id)], 5 * 60 * 1000);
    }
  } catch (e) { console.error('thumb failed for', item.id, e.message); }
}

// resume anything interrupted by a restart
for (const i of items) if (i.status === 'compressing') i.status = 'pending';
setTimeout(pump, 1500);

// ---------- API ----------
const wrap = fn => async (req, res) => { try { await fn(req, res); } catch (e) { res.status(400).json({ error: e.message }); } };

app.get('/api/photos', (req, res) => {
  res.json(items.slice().sort((a, b) => b.added - a.added));
});

app.post('/api/upload', upload.array('files'), wrap((req, res) => {
  let added = 0;
  for (const f of req.files || []) {
    const name = safeName(f.originalname);
    const ext = path.extname(name).toLowerCase();
    let type = null;
    if (IMG.includes(ext) || GIF.includes(ext)) type = 'image';
    else if (VID.includes(ext)) type = 'video';
    if (!type) { fs.unlinkSync(f.path); continue; } // skip non-media silently
    const id = Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
    const item = { id, name, type, origExt: ext, ext: ext, status: 'pending', origSize: f.size, size: f.size, added: Date.now() };
    fs.renameSync(f.path, path.join(LIB, `${id}_orig${ext}`));
    items.push(item);
    added++;
  }
  saveMeta();
  pump();
  res.json({ ok: true, added });
}));

app.post('/api/delete', wrap((req, res) => {
  const id = String(req.body.id || '');
  const idx = items.findIndex(i => i.id === id);
  if (idx === -1) throw new Error('not found');
  const item = items[idx];
  if (item.status === 'compressing') throw new Error('still compressing — try again in a bit');
  for (const p of [finalPath(item), origPath(item), thumbPath(item.id)]) fs.rmSync(p, { force: true });
  items.splice(idx, 1);
  saveMeta();
  res.json({ ok: true });
}));

app.get('/thumb/:id', wrap((req, res) => {
  const id = String(req.params.id);
  if (!/^[a-z0-9]+$/.test(id)) throw new Error('bad id');
  const p = thumbPath(id);
  if (!fs.existsSync(p)) return res.status(404).end();
  res.sendFile(p);
}));

app.get('/media/:id', wrap((req, res) => {
  const item = items.find(i => i.id === req.params.id);
  if (!item) throw new Error('not found');
  const p = item.status === 'done' || item.status === 'error' ? finalPath(item) : origPath(item);
  if (!fs.existsSync(p)) throw new Error('file missing');
  res.sendFile(p);
}));

// ---------- UI ----------
const JS = `
const $ = s => document.querySelector(s);
function fmtSize(n){ if(n<1024)return n+' B'; if(n<1048576)return (n/1024).toFixed(1)+' KB'; if(n<1073741824)return (n/1048576).toFixed(1)+' MB'; return (n/1073741824).toFixed(2)+' GB'; }
function esc(s){ return String(s).replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
let ITEMS = [];

async function load() {
  ITEMS = await (await fetch('/api/photos')).json();
  const busy = ITEMS.filter(i => i.status === 'pending' || i.status === 'compressing').length;
  $('#queue').textContent = busy ? ('compressing ' + busy + ' in background…') : '';
  if (!ITEMS.length) { $('#gallery').innerHTML = '<div class="empty">No photos yet — upload some!</div>'; return; }
  $('#gallery').innerHTML = ITEMS.map(i => {
    const busyItem = i.status === 'pending' || i.status === 'compressing';
    const badge = busyItem ? '<span class="pbadge">' + i.status + '</span>'
      : (i.compressed ? '<span class="pbadge ok">-' + Math.round(100 - i.size / i.origSize * 100) + '%</span>' : '');
    const play = i.type === 'video' ? '<span class="play"></span>' : '';
    const img = busyItem
      ? '<div class="ph-tile-inner wait">' + i.type + '</div>'
      : '<img loading="lazy" src="/thumb/' + i.id + '" onerror="this.outerHTML=\\'<div class=&quot;ph-tile-inner wait&quot;>' + i.type + '</div>\\'">';
    return '<div class="ph-tile" data-id="' + i.id + '">' + img + play + badge + '</div>';
  }).join('');
  if (busy) setTimeout(load, 4000);
}

$('#gallery').addEventListener('click', ev => {
  const tile = ev.target.closest('.ph-tile');
  if (!tile) return;
  const i = ITEMS.find(x => x.id === tile.dataset.id);
  if (!i) return;
  const url = '/media/' + i.id;
  let inner = i.type === 'video'
    ? '<video src="' + url + '" controls autoplay style="max-width:92vw;max-height:76vh;border-radius:10px"></video>'
    : '<img src="' + url + '" style="max-width:92vw;max-height:76vh;border-radius:10px">';
  const saved = i.compressed ? ' · compressed ' + fmtSize(i.origSize) + ' → ' + fmtSize(i.size) : '';
  $('#lb-body').innerHTML = inner;
  $('#lb-meta').innerHTML = esc(i.name) + ' · ' + fmtSize(i.size) + saved +
    ' &nbsp; <button id="lb-del" class="danger" style="padding:2px 10px;font-size:12px">delete</button>' +
    ' <a class="badge" href="' + url + '" download="' + esc(i.name) + '">Download</a>';
  $('#lb').style.display = 'flex';
  $('#lb-del').onclick = async () => {
    if (!confirm('Delete ' + i.name + '?')) return;
    const r = await (await fetch('/api/delete', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify({ id: i.id }) })).json();
    if (r.error) alert(r.error); else { closeLb(); load(); }
  };
});
function closeLb(){ $('#lb').style.display = 'none'; $('#lb-body').innerHTML = ''; }
$('#lb').addEventListener('click', ev => { if (ev.target.id === 'lb' || ev.target.id === 'lb-close') closeLb(); });
document.addEventListener('keydown', ev => { if (ev.key === 'Escape') closeLb(); });

$('#upload-input').addEventListener('change', async ev => {
  if (!ev.target.files.length) return;
  const fd = new FormData();
  for (const f of ev.target.files) fd.append('files', f);
  $('#upload-btn').textContent = 'Uploading…';
  await fetch('/api/upload', { method: 'POST', body: fd });
  $('#upload-btn').textContent = 'Upload photos & videos';
  ev.target.value = '';
  load();
});
$('#upload-btn').addEventListener('click', () => $('#upload-input').click());
document.body.addEventListener('dragover', ev => ev.preventDefault());
document.body.addEventListener('drop', async ev => {
  ev.preventDefault();
  if (!ev.dataTransfer.files.length) return;
  const fd = new FormData();
  for (const f of ev.dataTransfer.files) fd.append('files', f);
  await fetch('/api/upload', { method: 'POST', body: fd });
  load();
});
load();
`;

app.get('/', (req, res) => {
  res.send(page({
    title: 'Photos', app: 'Photos',
    extraCss: `
      #gallery { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 10px; }
      .ph-tile { position: relative; aspect-ratio: 1; border-radius: 12px; overflow: hidden; cursor: pointer; background: var(--panel); border: 1px solid var(--border); transition: transform .15s, box-shadow .15s; }
      .ph-tile:hover { transform: translateY(-4px); box-shadow: 0 12px 30px rgba(0,0,0,.45); }
      .ph-tile img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .ph-tile-inner.wait { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; font-size: 12px; letter-spacing: .1em; text-transform: uppercase; color: var(--muted); }
      .play { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: none; }
      .play::after { content: ''; width: 0; height: 0; border-left: 22px solid rgba(255,255,255,.92); border-top: 14px solid transparent; border-bottom: 14px solid transparent; filter: drop-shadow(0 2px 8px rgba(0,0,0,.6)); }
      .pbadge { position: absolute; bottom: 8px; left: 8px; font-size: 11px; background: rgba(0,0,0,.65); color: #ddd; padding: 2px 8px; border-radius: 20px; }
      .pbadge.ok { color: var(--green); }
      #lb { display: none; position: fixed; inset: 0; background: rgba(5,8,12,.9); z-index: 100; align-items: center; justify-content: center; flex-direction: column; gap: 12px; }
      #lb-meta { color: var(--muted); font-size: 13.5px; display: flex; align-items: center; gap: 8px; }
      #lb-close { position: absolute; top: 16px; right: 22px; font-size: 24px; background: none; border: none; color: var(--muted); cursor: pointer; }
      #lb-close:hover { color: var(--text); }
      #queue { color: var(--accent); font-size: 13px; }
    `,
    body: `
      <h1>Photos</h1>
      <div class="sub">Uploads compress automatically in the background — videos to 1080p H.264, images to quality JPEG. Originals are replaced once the smaller version is ready (kept if compression doesn't help).</div>
      <div class="toolbar">
        <button class="primary" id="upload-btn">Upload photos &amp; videos</button>
        <span id="queue"></span>
        <input type="file" id="upload-input" multiple accept="image/*,video/*" style="display:none">
      </div>
      <div id="gallery"></div>
      <div id="lb">
        <button id="lb-close">×</button>
        <div id="lb-body"></div>
        <div id="lb-meta"></div>
      </div>`,
    extraJs: JS,
  }));
});

app.listen(PORT, '127.0.0.1', () => console.log(`photos on http://127.0.0.1:${PORT}`));

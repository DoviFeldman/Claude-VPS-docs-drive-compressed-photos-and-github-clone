// docs — minimal personal Google Docs clone. Port 3002. Localhost only.
const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { page, esc, ago } = require('../lib/ui');

const PORT = 4002;
const ROOT = path.join(__dirname, '..', 'data', 'docs');
fs.mkdirSync(ROOT, { recursive: true });

const app = express();
app.use(express.json({ limit: '20mb' }));

const ID_RE = /^[a-z0-9]{6,32}$/;

function docPath(id) {
  if (!ID_RE.test(id)) throw new Error('bad id');
  return path.join(ROOT, id + '.json');
}
function readDoc(id) {
  const p = docPath(id);
  if (!fs.existsSync(p)) throw new Error('doc not found');
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}
function listDocs() {
  return fs.readdirSync(ROOT).filter(f => f.endsWith('.json')).map(f => {
    try { return { id: f.slice(0, -5), ...JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8')) }; }
    catch { return null; }
  }).filter(Boolean).sort((a, b) => b.updated - a.updated);
}
function textPreview(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n').replace(/<\/(p|div|h[1-6]|li)>/gi, '\n')
    .replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/\n{2,}/g, '\n').trim().slice(0, 260);
}

const wrap = fn => async (req, res) => { try { await fn(req, res); } catch (e) { res.status(400).json({ error: e.message }); } };

// ---------- Home: document cards ----------
app.get('/', (req, res) => {
  const docs = listDocs();
  const cards = docs.map(d => `
    <a class="card" href="/doc/${esc(d.id)}">
      <button class="del-x" data-id="${esc(d.id)}" title="Delete">×</button>
      <div class="name">${esc(d.title || 'Untitled')}</div>
      <div class="meta">edited ${ago(Math.floor(d.updated / 1000))}</div>
      <div class="peek">${esc(textPreview(d.html) || '(empty)')}</div>
    </a>`).join('');
  res.send(page({
    title: 'Docs', app: 'Docs', theme: 'light',
    body: `
      <h1>Documents</h1>
      <div class="sub">Click to open. Everything autosaves.</div>
      <div class="toolbar">
        <button class="primary" id="new-doc">+ New document</button>
      </div>
      ${docs.length ? `<div class="grid">${cards}</div>` : '<div class="empty">No documents yet.</div>'}`,
    extraJs: `
      document.getElementById('new-doc').addEventListener('click', async () => {
        const r = await fetch('/api/docs', { method: 'POST' });
        const d = await r.json();
        location.href = '/doc/' + d.id;
      });
      document.addEventListener('click', ev => {
        const del = ev.target.closest('.del-x');
        if (!del) return;
        ev.preventDefault(); ev.stopPropagation();
        if (confirm('Delete this document?'))
          fetch('/api/docs/' + del.dataset.id, { method: 'DELETE' }).then(() => location.reload());
      }, true);
    `,
  }));
});

app.post('/api/docs', wrap((req, res) => {
  const id = crypto.randomBytes(6).toString('hex');
  fs.writeFileSync(docPath(id), JSON.stringify({ title: '', html: '', updated: Date.now() }));
  res.json({ id });
}));

app.put('/api/docs/:id', wrap((req, res) => {
  const p = docPath(req.params.id);
  if (!fs.existsSync(p)) throw new Error('doc not found');
  const { title, html } = req.body || {};
  fs.writeFileSync(p, JSON.stringify({ title: String(title || ''), html: String(html || ''), updated: Date.now() }));
  res.json({ ok: true });
}));

app.delete('/api/docs/:id', wrap((req, res) => {
  fs.rmSync(docPath(req.params.id), { force: true });
  res.json({ ok: true });
}));

app.get('/api/docs/:id', wrap((req, res) => res.json(readDoc(req.params.id))));

// ---------- Editor ----------
app.get('/doc/:id', wrap((req, res) => {
  const id = req.params.id;
  readDoc(id); // 404 check
  res.send(page({
    title: 'Document', app: 'Docs', theme: 'light',
    extraCss: `
      main { max-width: 860px; }
      #title { width: 100%; font-size: 26px; font-weight: 700; background: none; border: none; color: var(--text); outline: none; padding: 6px 0; font-family: inherit; }
      #title::placeholder { color: #3d4754; }
      .edit-toolbar { display: flex; gap: 4px; padding: 8px 0 14px; border-bottom: 1px solid var(--border); margin-bottom: 22px; position: sticky; top: 57px; background: var(--bg); z-index: 10; align-items: center; }
      .edit-toolbar button { padding: 5px 11px; font-size: 13px; }
      #editor { min-height: 65vh; outline: none; font-size: 16px; line-height: 1.75; }
      #editor h1 { font-size: 26px; margin: 18px 0 8px; } #editor h2 { font-size: 20px; margin: 16px 0 6px; }
      #editor p { margin: 0 0 10px; } #editor ul, #editor ol { margin: 0 0 10px 26px; }
      #editor blockquote { border-left: 3px solid var(--accent); padding-left: 14px; color: var(--muted); margin: 10px 0; }
      #editor pre, #editor code { background: var(--panel); border-radius: 6px; font-family: ui-monospace, monospace; font-size: 14px; }
      #editor pre { padding: 12px; margin: 10px 0; } #editor code { padding: 1px 5px; }
      #status { margin-left: auto; color: var(--muted); font-size: 12.5px; }
    `,
    body: `
      <div class="crumbs"><a href="/">Documents</a></div>
      <input id="title" placeholder="Untitled document" autocomplete="off">
      <div class="edit-toolbar">
        <button data-cmd="bold" title="Bold"><b>B</b></button>
        <button data-cmd="italic" title="Italic"><i>I</i></button>
        <button data-cmd="underline" title="Underline"><u>U</u></button>
        <button data-cmd="strikeThrough" title="Strike"><s>S</s></button>
        <button data-block="h1">H1</button>
        <button data-block="h2">H2</button>
        <button data-block="p">¶</button>
        <button data-cmd="insertUnorderedList">• list</button>
        <button data-cmd="insertOrderedList">1. list</button>
        <button data-block="blockquote">"</button>
        <button data-block="pre">code</button>
        <span id="status">loaded</span>
      </div>
      <div id="editor" contenteditable="true" spellcheck="true"></div>`,
    extraJs: `
      const ID = ${JSON.stringify(id)};
      const editor = document.getElementById('editor');
      const titleEl = document.getElementById('title');
      const status = document.getElementById('status');

      const LS_KEY = 'doc-backup-' + ID;
      let timer = null, retryTimer = null, dirty = false, gen = 0, saving = false;

      function setStatus(text, color) {
        status.textContent = text;
        status.style.color = color || 'var(--muted)';
      }

      // Load from server; if the browser holds a newer unsaved local backup
      // (e.g. connection died mid-edit last time), restore it and save it up.
      fetch('/api/docs/' + ID).then(r => r.json()).then(d => {
        titleEl.value = d.title || '';
        editor.innerHTML = d.html || '';
        document.title = (d.title || 'Untitled') + ' — Docs';
        try {
          const b = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
          if (b && b.at > (d.updated || 0) && (b.html !== d.html || b.title !== d.title)) {
            titleEl.value = b.title; editor.innerHTML = b.html;
            setStatus('restored unsaved changes — saving…', 'var(--accent)');
            dirty = true; gen++; save();
          }
        } catch {}
      }).catch(() => setStatus('Could not load — check connection', 'var(--danger)'));

      function scheduleSave() {
        dirty = true; gen++;
        // instant local backup so nothing is ever lost, even if we go offline
        try { localStorage.setItem(LS_KEY, JSON.stringify({ title: titleEl.value, html: editor.innerHTML, at: Date.now() })); } catch {}
        setStatus('editing…');
        clearTimeout(timer); timer = setTimeout(save, 700);
      }

      async function save() {
        if (!dirty || saving) return;
        saving = true;
        const g = gen;
        try {
          const r = await fetch('/api/docs/' + ID, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title: titleEl.value, html: editor.innerHTML }),
          });
          if (!r.ok) throw new Error('server said ' + r.status);
          if (gen === g) {
            dirty = false;
            try { localStorage.removeItem(LS_KEY); } catch {}
            setStatus('saved ✓', 'var(--green)');
          } else {
            saving = false; return save(); // typed more while saving — go again
          }
          document.title = (titleEl.value || 'Untitled') + ' — Docs';
        } catch (e) {
          // offline or server unreachable: keep the text, warn, retry until it lands
          setStatus('Offline — changes kept locally, retrying…', 'var(--danger)');
          clearTimeout(retryTimer); retryTimer = setTimeout(save, 3000);
        } finally {
          saving = false;
        }
      }

      editor.addEventListener('input', scheduleSave);
      titleEl.addEventListener('input', scheduleSave);
      window.addEventListener('online', () => { if (dirty) { setStatus('reconnected — saving…', 'var(--accent)'); save(); } });
      window.addEventListener('beforeunload', ev => {
        if (dirty) { clearTimeout(timer); save(); ev.preventDefault(); ev.returnValue = ''; }
      });

      document.querySelectorAll('.edit-toolbar button').forEach(b => {
        b.addEventListener('mousedown', ev => ev.preventDefault()); // keep selection
        b.addEventListener('click', () => {
          if (b.dataset.cmd) document.execCommand(b.dataset.cmd, false, null);
          else if (b.dataset.block) document.execCommand('formatBlock', false, b.dataset.block);
          editor.focus(); scheduleSave();
        });
      });
      document.addEventListener('keydown', ev => {
        if ((ev.ctrlKey || ev.metaKey) && ev.key === 's') { ev.preventDefault(); clearTimeout(timer); save(); }
      });
    `,
  }));
}));

app.listen(PORT, '127.0.0.1', () => console.log(`docs on http://127.0.0.1:${PORT}`));

// Mirrors every repo to one GitHub "backup" repo (each repo = a folder there).
// Configure via /root/apps/config.json: { "backupRemote": "https://TOKEN@github.com/you/your-backup-repo.git" }
// config.json is gitignored — never commit it. No config file = backup silently disabled.
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');

const APPS = path.join(__dirname, '..');
const REPOS = path.join(APPS, 'data', 'repos');
const BACKUP = path.join(APPS, 'data', 'backup-repo');

let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(path.join(APPS, 'config.json'), 'utf8')); } catch {}
const enabled = !!cfg.backupRemote;

function sh(cmd, args, cwd) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { cwd, maxBuffer: 32 * 1024 * 1024, timeout: 5 * 60 * 1000 },
      (e, so, se) => e ? reject(new Error((se || e.message).trim().slice(-500))) : resolve(so));
  });
}

// serialize all backup work so pushes never race each other
let chain = Promise.resolve();
let lastError = null;
function queue(job) {
  chain = chain.then(job).then(
    () => { lastError = null; },
    e => { lastError = e.message; console.error('[backup]', e.message); });
  return chain;
}

async function ensureClone() {
  if (fs.existsSync(path.join(BACKUP, '.git'))) return;
  await sh('git', ['clone', cfg.backupRemote, BACKUP]);
}

// Sync one repo's current files into the backup repo and push. Deleted repo -> folder removed.
function syncRepo(name, message) {
  if (!enabled) return;
  queue(async () => {
    await ensureClone();
    const src = path.join(REPOS, name);
    const dst = path.join(BACKUP, name);
    if (fs.existsSync(src)) {
      await sh('rsync', ['-a', '--delete', '--exclude', '.git', src + '/', dst + '/']);
    } else {
      fs.rmSync(dst, { recursive: true, force: true });
    }
    await sh('git', ['add', '-A'], BACKUP);
    const status = (await sh('git', ['status', '--porcelain'], BACKUP)).trim();
    if (!status) return;
    await sh('git', ['-c', 'user.name=Dovid', '-c', 'user.email=dovid@localhost',
      'commit', '-m', (message || 'Sync ' + name).slice(0, 200)], BACKUP);
    await sh('git', ['pull', '--rebase'], BACKUP).catch(() => {});
    await sh('git', ['push'], BACKUP);
  });
}

// On startup, bring the backup fully up to date with whatever exists locally.
function syncAll() {
  if (!enabled) return;
  let names = [];
  try {
    names = fs.readdirSync(REPOS).filter(n => {
      try { return fs.statSync(path.join(REPOS, n, '.git')).isDirectory(); } catch { return false; }
    });
  } catch {}
  for (const n of names) syncRepo(n, 'Startup sync: ' + n);
}

module.exports = { enabled, syncRepo, syncAll, status: () => ({ enabled, lastError }) };

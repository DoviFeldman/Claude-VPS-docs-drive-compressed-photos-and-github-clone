# Claude VPS — Docs, Drive, Photos & GitHub Clone

Four minimal, single-user, self-hosted web apps for your own VPS. No accounts, no database, no build step — just Node, Express, git, and ffmpeg. Built to be simple enough to read in an afternoon.

| App | Port | Theme | What it is |
|---|---|---|---|
| **Repos** | 4000 | dark | GitHub clone. Create repos (any name — spaces, punctuation, whatever). Write/paste code in the browser, edit it later, or upload files; every save is a real git commit. File history, commit log, colored diffs. Optionally mirrors everything to a real GitHub repo as backup after every change. |
| **Drive** | 4001 | light | Google Drive clone. Files and folders as big hover cards that preview their contents (folder listings, text snippets, image thumbnails). Single click opens an in-page viewer. Drag & drop upload. |
| **Docs** | 4002 | light | Google Docs clone. Cards with content previews; a clean contenteditable editor with basic formatting. Autosaves ~0.7s after you stop typing, keeps a local backup in the browser, survives disconnections (retries until saved, restores unsaved text on reload). |
| **Photos** | 4003 | dark | Google Photos clone. Upload images and videos; a background worker compresses them automatically (videos to 1080p H.264 CRF 28, images to JPEG ~q85 max 2400px). Originals are replaced only if the compressed copy is at least 5% smaller; GIFs are left untouched. |

Everything binds to **127.0.0.1 only** — nothing is reachable from the internet. You use the apps through an SSH tunnel (below), which also acts as your "login".

## Install

Requirements: a Linux VPS with Node 18+, git, ffmpeg, and rsync (`apt install git ffmpeg rsync nodejs npm`).

```bash
git clone https://github.com/DoviFeldman/Claude-VPS-docs-drive-compressed-photos-and-github-clone.git apps
cd apps
npm install
node githost/server.js   # and/or drive, docs, photos — each is standalone
```

Or run them as services — copy the units from `systemd/` into `/etc/systemd/system/`, adjust the paths inside if you didn't clone to `/root/apps`, then:

```bash
systemctl daemon-reload
systemctl start myapps-githost myapps-drive myapps-docs myapps-photos
systemctl enable myapps-{githost,drive,docs,photos}   # optional: start on boot
```

## Reaching the apps

From your own computer:

```bash
ssh -L 4000:localhost:4000 -L 4001:localhost:4001 -L 4002:localhost:4002 -L 4003:localhost:4003 user@YOUR_SERVER_IP
```

Then open http://localhost:4000 (Repos), :4001 (Drive), :4002 (Docs), :4003 (Photos). The top nav links between all four.

If you'd rather expose them publicly, put nginx with basic auth + TLS in front and proxy to these ports — do **not** just bind them to 0.0.0.0, there is no login built in.

## GitHub backup (optional)

The Repos app can mirror every repository into one GitHub repo — each local repo becomes a folder there, and every commit you make through the app is pushed automatically (repo deletions sync too; it also does a full catch-up sync on startup).

1. Create a private repo on GitHub (with any initial commit, e.g. a README).
2. Create a GitHub personal access token with `repo` scope.
3. In the project root, create `config.json` (it's gitignored — it holds your token):

```json
{ "backupRemote": "https://YOUR_TOKEN@github.com/you/your-backup-repo.git" }
```

4. Restart the Repos app. The home page will note "Mirrored to GitHub after every change", and any backup error shows up there in red.

No config file = backup silently off.

## Run code from the browser (off by default)

The Repos app includes a runner for `.py`, `.js`, and `.sh` files (30s timeout, output shown in the browser). It is **disabled by default** because it executes code on your server. To enable it, start the service with the environment variable `ENABLE_RUNNER=1`:

```bash
# systemd: add this line under [Service] in myapps-githost.service, then daemon-reload + restart
Environment=ENABLE_RUNNER=1
```

A "Run" button then appears on runnable files.

## Web terminal (off by default)

`systemd/myapps-terminal.service` runs [ttyd](https://github.com/tsl0922/ttyd) on localhost:4004 — a full shell in your browser (through the same SSH tunnel: add `-L 4004:localhost:4004`). From there you can do anything you'd do over SSH, including installing and running [Claude Code](https://claude.com/claude-code):

```bash
npm install -g @anthropic-ai/claude-code
claude
```

It's installed but **not started and not enabled**. Turn it on only when you want it:

```bash
systemctl start myapps-terminal    # on
systemctl stop myapps-terminal     # off
```

## Where your data lives

```
data/
  repos/    one real git repo per repository (they're normal repos — clone them, run git in them)
  drive/    plain files and folders, exactly as uploaded
  docs/     one JSON file per document
  photos/   library/ (media) · thumbs/ · meta.json
  backup-repo/   local clone of your GitHub backup repo (auto-managed)
```

Back up = copy `data/`. Nothing else holds state.

## Code layout

- `lib/ui.js` — shared page shell, dark + light themes, helpers
- `githost/server.js` + `githost/backup.js` — Repos app and GitHub mirroring
- `drive/server.js`, `docs/server.js`, `photos/server.js` — one self-contained server each
- `systemd/` — service units for all five services (four apps + optional terminal)

MIT-style: do whatever you want with it.

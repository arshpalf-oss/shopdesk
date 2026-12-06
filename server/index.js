// shopdesk — local entry point. Serves the API and (if built) the SPA on one port.
// For desktop use, electron/main.cjs starts this same app in-process instead.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, initDb } from './db.js';

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';

// the database must exist before any route can serve traffic
await initDb();
const { app } = await import('./app.js');

const DIST = path.join(ROOT, 'dist');

// serve the built SPA in production
if (fs.existsSync(DIST)) {
  app.use(express.static(DIST, { maxAge: '1h', index: false }));
  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api')) return res.sendFile(path.join(DIST, 'index.html'));
    next();
  });
} else {
  // dist/ is gitignored — a fresh clone has no built UI. Don't answer bare
  // "Cannot GET /" like Express does; say exactly what to run.
  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api')) {
      return res.status(503).type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>shopdesk — build the UI first</title><style>body{background:#0a0e17;color:#e8ecf4;font-family:system-ui,-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0}.box{max-width:560px;padding:36px;border:1px solid #2a3350;border-radius:16px;background:#10162a}h1{font-size:19px;margin:0 0 6px;color:#b7f04f}p{color:#aab3cc;font-size:14px;line-height:1.6}code,pre{background:#0a0e17;border:1px solid #2a3350;border-radius:8px;color:#b7f04f}code{padding:2px 6px;font-size:12.5px}pre{padding:12px 14px;font-size:13px;overflow:auto}small{color:#6b7594;font-size:12px}a{color:#b7f04f}</style></head><body><div class="box"><h1>shopdesk is running — but the interface isn't built yet</h1><p>This is normal on a fresh clone: the compiled UI (\`dist/\`) is not committed to the repo. The API is alive (<a href="/api/ready">/api/ready</a>); the web pages just don't exist on this machine yet.</p><p>Fix takes one command:</p><pre>npm run build
npm start</pre><p>Then reload <code>http://127.0.0.1:8787</code>. If the build complains about <code>esbuild</code>, approve its install script first: <code>npm approve-scripts esbuild</code> (your npm blocked it).</p><small>On the packaged desktop app this page never appears — the UI ships inside the installer.</small></div></body></html>`);
    }
    next();
  });
}

// final 404 for unknown API routes
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

app.listen(PORT, HOST, () => {
  console.log(`shopdesk listening on http://${HOST}:${PORT} (local SQLite database)`);
});

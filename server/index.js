// shopdesk — local entry point. Serves the API and (if built) the SPA on one port.
// For desktop use, electron/main.cjs starts this same app in-process instead.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, initDb } from './db.js';

const PORT = Number(process.env.PORT || 8787);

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
}

// final 404 for unknown API routes
app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

app.listen(PORT, '127.0.0.1', () => {
  console.log(`shopdesk listening on http://127.0.0.1:${PORT} (local SQLite database)`);
});

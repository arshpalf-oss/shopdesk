// shopdesk — bundled desktop entry. esbuild packs this (and the whole server)
// into dist-server/server.mjs so the packaged app needs no node_modules closure,
// only sql.js (kept external for its .wasm file).
import path from 'node:path';
import fs from 'node:fs';
import { initDb } from './db.js';

export async function startShopdesk(distPath) {
  await initDb(); // honors SHOPDESK_DB (Electron sets it to <userData>/shopdesk.db)
  const { app } = await import('./app.js');
  const { default: express } = await import('express');

  if (distPath && fs.existsSync(distPath)) {
    app.use(express.static(distPath, { maxAge: '1h', index: false }));
    app.use((req, res, next) => {
      if (req.method === 'GET' && !req.path.startsWith('/api')) return res.sendFile(path.join(distPath, 'index.html'));
      next();
    });
  }
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Not found.' }));

  return new Promise((resolve, reject) => {
    const server = app.listen(0, '127.0.0.1', () => resolve(server.address().port));
    server.on('error', reject);
  });
}

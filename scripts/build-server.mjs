// Bundle the server for the desktop app (see server/desktop-entry.js).
import { build } from 'esbuild';
import fs from 'node:fs';

fs.rmSync('dist-server', { recursive: true, force: true });
await build({
  entryPoints: ['server/desktop-entry.js'],
  outfile: 'dist-server/server.cjs',
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  sourcemap: false,
  minify: false,
  external: ['sql.js'], // kept external: ships as node_modules/sql.js with its .wasm
  logLevel: 'info',
});
console.log('dist-server/server.cjs written');

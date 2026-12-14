// Moves the Vite HTML entry out of the way so Vercel routes every page request
// through the server renderer (api/direct-seo.ts?kind=page), which injects
// per-page SEO tags and crawlable HTML into this shell.
import fs from 'fs';
import path from 'path';

const dist = path.resolve(process.argv[2] || 'dist');
const source = path.join(dist, 'index.html');
const target = path.join(dist, 'app-shell.html');

if (!fs.existsSync(source)) {
  console.error('[finalize-build] dist/index.html not found; did vite build run?');
  process.exit(1);
}
fs.renameSync(source, target);
console.log('[finalize-build] dist/index.html -> dist/app-shell.html');

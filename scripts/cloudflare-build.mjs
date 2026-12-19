// Prepares dist/ for Cloudflare after `npm run build`: writes dist/_headers so
// static files get the same headers that vercel.json gives them on Vercel.
// (Responses from the Worker set their own headers in worker/index.ts.)
import fs from 'fs';
import path from 'path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const dist = path.join(root, 'dist');
const vercel = JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8'));

if (!fs.existsSync(path.join(dist, 'app-shell.html'))) {
  console.error('[cloudflare-build] dist/app-shell.html not found; run `npm run build` first.');
  process.exit(1);
}

const toPattern = (source) => source.replace(/\(\.\*\)/g, '*').replace(/:(\w+)\*/g, '*');
const blocks = (vercel.headers || []).map(({ source, headers }) =>
  [toPattern(source), ...headers.map(({ key, value }) => `  ${key}: ${value}`)].join('\n'),
);
fs.writeFileSync(path.join(dist, '_headers'), blocks.join('\n\n') + '\n');
console.log(`[cloudflare-build] wrote dist/_headers (${blocks.length} rules)`);

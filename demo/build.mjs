// Assembles the browser preview: the two real Custom UI builds plus a guided wrapper page.
//   node demo/build.mjs           -> demo/dist (static files)
//   node demo/build.mjs --serve   -> the same, then http://localhost:4173
import { cp, mkdir, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const dist = join(here, 'dist');
const ui = join(here, '..', 'static', 'ui', 'build');

await rm(dist, { recursive: true, force: true });
await mkdir(dist, { recursive: true });
await cp(join(ui, 'issue-panel'), join(dist, 'issue-panel'), { recursive: true });
await cp(join(ui, 'global-page'), join(dist, 'global-page'), { recursive: true });
await cp(join(here, 'index.html'), join(dist, 'index.html'));
await cp(join(ui, 'issue-panel', 'icon.svg'), join(dist, 'icon.svg'));
console.log('Demo built in demo/dist');

if (process.argv.includes('--serve')) {
  const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
  const port = Number(process.env.PORT) || 4173;
  createServer(async (req, res) => {
    try {
      let path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      if (path.endsWith('/')) path += 'index.html';
      const file = normalize(join(dist, path));
      if (!file.startsWith(dist + sep)) throw new Error('outside dist');
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'application/octet-stream' }).end(body);
    } catch {
      res.writeHead(404).end('Not found');
    }
  }).listen(port, '127.0.0.1', () => console.log(`Open http://localhost:${port}`));
}

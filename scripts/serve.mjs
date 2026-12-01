import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, extname } from 'node:path';
const root = resolve(process.argv.includes('--dist') ? 'dist' : '.');
const publicFiles = new Set(['index.html', 'admin.html', 'app.js', 'admin.js', 'style.css', 'admin.css', 'firebase-config.js', 'logo.svg', 'favicon.svg', '404.html']);
const types = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.json':'application/json; charset=utf-8', '.css':'text/css; charset=utf-8', '.svg':'image/svg+xml', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.webp':'image/webp', '.png':'image/png' };
http.createServer(async (req, res) => {
  try {
    let path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname).replace(/^\/+/, '') || 'index.html';
    if (path.includes('..') || path.includes('\\') || !(publicFiles.has(path) || /^(src|data|imgs)\/[\w ./-]+$/.test(path))) throw new Error('Not found');
    const file = resolve(root, path);
    if (!file.startsWith(root + '/') && !file.startsWith(root + '\\')) throw new Error('Not found');
    if (!(await stat(file)).isFile()) throw new Error('Not found');
    res.writeHead(200, {'Content-Type': types[extname(file)] || 'application/octet-stream', 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff'});
    res.end(await readFile(file));
  } catch { res.writeHead(404, {'Content-Type':'text/plain'}); res.end('Not found'); }
}).listen(4173, '127.0.0.1', () => console.log('Cook: http://127.0.0.1:4173'));

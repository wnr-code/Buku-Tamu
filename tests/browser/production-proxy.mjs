import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

// Serve the exact dist/ bundle used for the PWA and Capacitor sync. Only public
// read-only API GET requests are proxied; no production credentials are needed.
const port = Number(process.env.PORT || 4175);
const productionOrigin = process.env.PRODUCTION_API_ORIGIN || 'https://bukutamu.cgs.my.id';
const root = resolve('dist');
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.woff': 'font/woff', '.woff2': 'font/woff2',
};

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url || '/', 'http://localhost');
    if (url.pathname.startsWith('/api/')) {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        response.writeHead(405, { Allow: 'GET, HEAD' });
        response.end('Read-only production smoke proxy.');
        return;
      }
      const headers = new Headers({ Accept: 'application/json' });
      // Preserve the real browser client across the local proxy. Replacing its
      // User-Agent with Node/undici changes the request evaluated by edge/WAF
      // rules and makes this browser test fail before Chromium is exercised.
      if (request.headers['user-agent']) headers.set('User-Agent', request.headers['user-agent']);
      if (request.headers['accept-language']) headers.set('Accept-Language', request.headers['accept-language']);
      const upstream = await fetch(new URL(`${url.pathname}${url.search}`, productionOrigin), {
        headers, signal: AbortSignal.timeout(30000),
      });
      const cfRay = upstream.headers.get('cf-ray');
      response.writeHead(upstream.status, {
        'Content-Type': upstream.headers.get('content-type') || 'application/json',
        'Cache-Control': 'no-store',
        ...(cfRay ? { 'CF-RAY': cfRay } : {}),
      });
      response.end(request.method === 'HEAD' ? undefined : Buffer.from(await upstream.arrayBuffer()));
      return;
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { Allow: 'GET, HEAD' }); response.end(); return;
    }
    let path = resolve(root, `.${decodeURIComponent(url.pathname)}`);
    if (path !== root && !path.startsWith(`${root}${sep}`)) { response.writeHead(403); response.end(); return; }
    try { if ((await stat(path)).isDirectory()) path = resolve(path, 'index.html'); }
    catch { path = resolve(root, 'index.html'); }
    const body = await readFile(path);
    response.writeHead(200, { 'Content-Type': mime[extname(path)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    response.end(request.method === 'HEAD' ? undefined : body);
  } catch (error) {
    response.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
    response.end(error instanceof Error ? error.message : 'Production smoke proxy failed.');
  }
});
server.listen(port, '127.0.0.1', () => console.log(`Read-only production smoke server: http://127.0.0.1:${port}`));

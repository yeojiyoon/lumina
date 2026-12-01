// Netlify 환경을 흉내 낸 로컬 서버: public 정적 파일 + /api/llm(엣지 함수) + /api/sync(메모리 저장소)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
const envVals = { APP_ACCESS_TOKEN: 'sim-token', CUSTOM_BASE_URL: 'http://localhost:9999/v1', CUSTOM_API_KEY: 'srv-key' };
globalThis.Netlify = { env: { get: (k) => envVals[k] } };
process.env.APP_ACCESS_TOKEN = 'sim-token';
const { default: llm } = await import('../netlify/edge-functions/llm.js');
const { default: sync } = await import('./output/fn/sync-test.mjs');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost:8081');
  if (url.pathname.startsWith('/api/')) {
    const chunks = []; for await (const c of req) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const r = new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body, duplex: 'half' });
    const out = await (url.pathname === '/api/llm' ? llm(r) : sync(r));
    res.writeHead(out.status, Object.fromEntries(out.headers));
    if (out.body) for await (const c of out.body) res.write(c);
    res.end(); return;
  }
  let p = url.pathname === '/' ? '/index.html' : url.pathname;
  try { const f = await readFile(join('public', p)); res.writeHead(200, { 'content-type': types[extname(p)] || 'application/octet-stream' }); res.end(f); }
  catch { res.writeHead(404); res.end(); }
}).listen(8081, () => console.log('netlify sim 8081'));

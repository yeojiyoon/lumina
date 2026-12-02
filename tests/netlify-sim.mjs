// Netlify 환경을 흉내 낸 로컬 서버: public 정적 파일 + /api/llm(엣지 함수) + /api/sync(메모리 저장소)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
const envVals = { APP_ACCESS_TOKEN: 'sim-token', CUSTOM_BASE_URL: 'http://localhost:9999/v1', CUSTOM_API_KEY: 'srv-key' };
globalThis.Netlify = { env: { get: (k) => envVals[k] } };
process.env.APP_ACCESS_TOKEN = 'sim-token';
const { default: llm } = await import('../netlify/edge-functions/llm.js');
const { default: sync } = await import('./output/fn/sync-test.mjs');
// 계정 함수: @netlify/blobs를 메모리 저장소로 바꾼 사본
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
mkdirSync(new URL('./output/fn/', import.meta.url), { recursive: true });
const accSrc = readFileSync(new URL('../netlify/functions/account.mjs', import.meta.url), 'utf8').replace("import { getStore } from '@netlify/blobs';", `
const mem = globalThis.__accMem || (globalThis.__accMem = new Map());
const getStore = () => ({
  get: async (k, o) => { if (!mem.has(k)) return null; const v = mem.get(k); return o?.type === 'json' ? JSON.parse(v) : v; },
  set: async (k, v) => { mem.set(k, v); }, setJSON: async (k, v) => { mem.set(k, JSON.stringify(v)); },
  getMetadata: async (k) => mem.has(k) ? {} : null, delete: async (k) => { mem.delete(k); },
  list: async ({ prefix }) => ({ blobs: [...mem.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }),
});`);
writeFileSync(new URL('./output/fn/account-sim.mjs', import.meta.url), accSrc);
const { default: accountFn } = await import('./output/fn/account-sim.mjs');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost:8081');
  if (url.pathname.startsWith('/api/')) {
    const chunks = []; for await (const c of req) chunks.push(c);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const r = new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body, duplex: 'half' });
    const out = await (url.pathname === '/api/llm' ? llm(r) : url.pathname === '/api/account' ? accountFn(r) : sync(r));
    res.writeHead(out.status, Object.fromEntries(out.headers));
    if (out.body) for await (const c of out.body) res.write(c);
    res.end(); return;
  }
  let p = url.pathname === '/' ? '/index.html' : url.pathname;
  try { const f = await readFile(join('public', p)); res.writeHead(200, { 'content-type': types[extname(p)] || 'application/octet-stream' }); res.end(f); }
  catch { res.writeHead(404); res.end(); }
}).listen(8081, () => console.log('netlify sim 8081'));

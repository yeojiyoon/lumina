// Netlify 서버 함수(프록시/동기화) 로직 테스트 — Netlify 환경 없이 핸들러를 직접 호출
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const envVals = { APP_ACCESS_TOKEN: 'secret-token-123', CUSTOM_BASE_URL: 'http://localhost:9999/v1', CUSTOM_API_KEY: 'srv-key', OPENAI_API_KEY: 'sk-test' };
globalThis.Netlify = { env: { get: (k) => envVals[k] } };
const { default: llm, config } = await import('../netlify/edge-functions/llm.js');
const results = [];
const ok = (n, c) => { results.push([n, c]); console.log((c ? 'PASS ' : 'FAIL ') + n); };
const call = (body, token = 'secret-token-123', method = 'POST') => llm(new Request('http://x/api/llm', { method, headers: { 'content-type': 'application/json', 'x-app-token': token }, body: method === 'POST' ? JSON.stringify(body) : undefined }));

ok('프록시: 토큰 없으면 401', (await call({ ping: true }, '')).status === 401);
ok('프록시: 틀린 토큰 401', (await call({ ping: true }, 'wrong')).status === 401);
const ping = await (await call({ ping: true })).json();
ok('프록시: ping → 등록된 키 목록', ping.ok && ping.providers.includes('openai') && ping.providers.includes('custom'));
ok('프록시: 허용되지 않은 경로 차단', (await call({ provider: 'custom', path: '/../../etc', body: {} })).status === 400);
ok('프록시: 알 수 없는 서비스 차단', (await call({ provider: 'evil', path: '/chat/completions', body: {} })).status === 400);
ok('프록시: 키 미설정 서비스 안내', (await call({ provider: 'anthropic', path: '/messages', body: {} })).status === 400);
const r = await call({ provider: 'custom', path: '/chat/completions', headers: { 'content-type': 'application/json', authorization: 'Bearer client-should-not-pass' }, body: { model: 'm', stream: true, messages: [{ role: 'user', content: '프록시 테스트' }] } });
const text = await r.text();
ok('프록시: 스트리밍 전달', r.status === 200 && text.includes('data:') && text.includes('[DONE]'));
const log = JSON.parse(readFileSync(new URL('./output/mock-log.json', import.meta.url)));
const last = log[log.length - 1];
ok('프록시: 서버 키 주입 + 클라이언트 인증 헤더 차단', last.headers.authorization === 'Bearer srv-key');
ok('프록시: 응답에 키 노출 없음', !text.includes('srv-key'));
ok('프록시: GET 메서드 거부', (await llm(new Request('http://x/api/llm'))).status === 405);
ok('프록시: rateLimit 설정', config.rateLimit.windowLimit > 0 && config.path === '/api/llm');

// ----- 동기화 함수: @netlify/blobs를 메모리 저장소로 대체해 로직 검증 -----
mkdirSync(new URL('./output/fn/', import.meta.url), { recursive: true });
const src = readFileSync(new URL('../netlify/functions/sync.mjs', import.meta.url), 'utf8')
  .replace("import { getStore } from '@netlify/blobs';", `
const mem = new Map();
const getStore = () => ({
  get: async (k, o) => { if (!mem.has(k)) return null; const v = mem.get(k); return o?.type === 'json' ? JSON.parse(v) : v; },
  set: async (k, v) => { mem.set(k, v); }, setJSON: async (k, v) => { mem.set(k, JSON.stringify(v)); },
  getMetadata: async (k) => mem.has(k) ? {} : null, delete: async (k) => { mem.delete(k); },
  list: async ({ prefix }) => ({ blobs: [...mem.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }),
});
globalThis.__mem = mem;`);
writeFileSync(new URL('./output/fn/sync-test.mjs', import.meta.url), src);
process.env.APP_ACCESS_TOKEN = 'secret-token-123';
const { default: sync } = await import('./output/fn/sync-test.mjs');
const H = { 'x-app-token': 'secret-token-123' };
ok('동기화: 토큰 없으면 401', (await sync(new Request('http://x/api/sync'))).status === 401);
ok('동기화: 처음엔 데이터 없음', (await (await sync(new Request('http://x/api/sync', { headers: H }))).json()).exists === false);
const payload = new TextEncoder().encode(JSON.stringify({ hello: '안녕'.repeat(1000) }));
const half = Math.ceil(payload.length / 2);
for (const [i, part] of [[0, payload.slice(0, half)], [1, payload.slice(half)]]) {
  ok(`동기화: 조각 ${i} 업로드`, (await sync(new Request(`http://x/api/sync?snap=abc12345&part=${i}`, { method: 'PUT', headers: H, body: part }))).status === 200);
}
ok('동기화: 조각 누락 시 커밋 거부', (await sync(new Request('http://x/api/sync?commit=1', { method: 'POST', headers: H, body: JSON.stringify({ snapId: 'abc12345', parts: 3, size: payload.length }) }))).status === 400);
ok('동기화: 커밋', (await sync(new Request('http://x/api/sync?commit=1', { method: 'POST', headers: H, body: JSON.stringify({ snapId: 'abc12345', parts: 2, size: payload.length, ts: 1 }) }))).status === 200);
const info = await (await sync(new Request('http://x/api/sync', { headers: H }))).json();
ok('동기화: 메타 조회', info.exists && info.meta.parts === 2);
const p0 = new Uint8Array(await (await sync(new Request('http://x/api/sync?snap=abc12345&part=0', { headers: H }))).arrayBuffer());
const p1 = new Uint8Array(await (await sync(new Request('http://x/api/sync?snap=abc12345&part=1', { headers: H }))).arrayBuffer());
const joined = new Uint8Array(p0.length + p1.length); joined.set(p0); joined.set(p1, p0.length);
ok('동기화: 내려받은 데이터 일치', new TextDecoder().decode(joined) === new TextDecoder().decode(payload));
await sync(new Request('http://x/api/sync?snap=newsnap99&part=0', { method: 'PUT', headers: H, body: payload }));
await sync(new Request('http://x/api/sync?commit=1', { method: 'POST', headers: H, body: JSON.stringify({ snapId: 'newsnap99', parts: 1, size: payload.length }) }));
ok('동기화: 이전 스냅샷 정리', ![...globalThis.__mem.keys()].some((k) => k.includes('abc12345')));
ok('동기화: 잘못된 ID 거부', (await sync(new Request('http://x/api/sync?snap=../x&part=0', { headers: H }))).status === 400);

// ----- 계정 함수 (/api/account) -----
const accSrc = readFileSync(new URL('../netlify/functions/account.mjs', import.meta.url), 'utf8')
  .replace("import { getStore } from '@netlify/blobs';", `
const mem = new Map();
const getStore = () => ({
  get: async (k, o) => { if (!mem.has(k)) return null; const v = mem.get(k); return o?.type === 'json' ? JSON.parse(v) : v; },
  set: async (k, v) => { mem.set(k, v); }, setJSON: async (k, v) => { mem.set(k, JSON.stringify(v)); },
  getMetadata: async (k) => mem.has(k) ? {} : null, delete: async (k) => { mem.delete(k); },
  list: async ({ prefix }) => ({ blobs: [...mem.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }),
});
globalThis.__accMem = mem;`);
writeFileSync(new URL('./output/fn/account-test.mjs', import.meta.url), accSrc);
process.env.MAX_ACCOUNTS = '2';
const { default: acc, config: accConfig } = await import('./output/fn/account-test.mjs');
const AH = (u, a) => ({ 'x-user': encodeURIComponent(u), 'x-auth': a.repeat(64).slice(0, 64) });
const L = (u, a) => acc(new Request('http://x/api/account?login=1', { method: 'POST', headers: AH(u, a) }));
ok('계정: 인증값 형식 검사', (await acc(new Request('http://x/api/account', { headers: { 'x-user': 'abc', 'x-auth': 'zz' } }))).status === 400);
ok('계정: 처음 로그인 → 계정 생성', (await (await L('여지', 'a')).json()).created === true);
ok('계정: 같은 아이디 다시 로그인', (await L('여지', 'a')).status === 200);
ok('계정: 틀린 비밀번호 401', (await L('여지', 'b')).status === 401);
ok('계정: 비밀번호 해시만 저장', ![...globalThis.__accMem.values()].some((v) => String(v).includes('a'.repeat(64))));
await L('second', 'c');
ok('계정: 계정 수 제한', (await L('third', 'd')).status === 403);
const put = (snap, a = 'a') => acc(new Request(`http://x/api/account?snap=${snap}&part=0`, { method: 'PUT', headers: AH('여지', a), body: new Uint8Array([1, 2, 3]) }));
const commit = (body) => acc(new Request('http://x/api/account?commit=1', { method: 'POST', headers: AH('여지', 'a'), body: JSON.stringify(body) }));
ok('계정: 틀린 인증으로 업로드 거부', (await put('snapaaaa1', 'b')).status === 401);
await put('snapaaaa1');
ok('계정: 첫 저장', (await commit({ snapId: 'snapaaaa1', parts: 1, size: 3, baseSnap: null })).status === 200);
await put('snapbbbb2');
ok('계정: 다른 기기가 먼저 저장했으면 409', (await commit({ snapId: 'snapbbbb2', parts: 1, size: 3, baseSnap: null })).status === 409);
ok('계정: 덮어쓰기 선택 시 저장', (await commit({ snapId: 'snapbbbb2', parts: 1, size: 3 })).status === 200);
ok('계정: 다른 사람 데이터와 분리', (await (await acc(new Request('http://x/api/account', { headers: AH('second', 'c') }))).json()).exists === false);
ok('계정: rateLimit 설정', accConfig.rateLimit.windowLimit > 0 && accConfig.path === '/api/account');

const passed = results.filter((r) => r[1]).length;
console.log(`\n결과: ${passed}/${results.length} 통과`);
writeFileSync(new URL('./output/functions-results.json', import.meta.url), JSON.stringify(results));
process.exit(passed === results.length ? 0 : 1);

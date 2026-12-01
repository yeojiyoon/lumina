// =============================================================
// Netlify Function — 클라우드 동기화 (/api/sync)
// 전체 백업 데이터를 내 Netlify 계정의 Blobs 저장소에 보관/조회한다.
// 접근 토큰(APP_ACCESS_TOKEN)이 맞아야만 사용할 수 있다.
//
//  GET  /api/sync                       → 저장된 스냅샷 정보
//  GET  /api/sync?snap=ID&part=N        → 스냅샷 조각 N 내려받기
//  PUT  /api/sync?snap=ID&part=N        → 스냅샷 조각 N 올리기 (4MB 이하)
//  POST /api/sync?commit=1  {meta}      → 업로드 완료 표시 + 이전 스냅샷 삭제
// =============================================================
import { getStore } from '@netlify/blobs';

const MAX_PART = 5 * 1024 * 1024;
const MAX_PARTS = 200;

function json(status, obj) {
  return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}
function safeEqual(a, b) {
  const x = Buffer.from(a), y = Buffer.from(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] || 0) ^ (y[i] || 0);
  return diff === 0;
}
const validId = (s) => /^[a-z0-9]{6,24}$/.test(s || '');

export default async (req) => {
  const expected = process.env.APP_ACCESS_TOKEN;
  if (!expected) return json(503, { error: '서버에 APP_ACCESS_TOKEN 환경변수가 설정되지 않았습니다.' });
  const token = req.headers.get('x-app-token') || '';
  if (!token || !safeEqual(token, expected)) return json(401, { error: '접근 토큰이 올바르지 않습니다.' });

  const store = getStore({ name: 'lumina-sync', consistency: 'strong' });
  const url = new URL(req.url);
  const snap = url.searchParams.get('snap');
  const part = url.searchParams.get('part');

  try {
    if (req.method === 'GET' && !snap) {
      const meta = await store.get('meta', { type: 'json' });
      return json(200, meta ? { exists: true, meta } : { exists: false });
    }
    if (req.method === 'GET' && snap) {
      if (!validId(snap) || !/^\d+$/.test(part || '')) return json(400, { error: '잘못된 요청' });
      const data = await store.get(`snap/${snap}/${part}`, { type: 'arrayBuffer' });
      if (!data) return json(404, { error: '데이터 조각을 찾을 수 없습니다.' });
      return new Response(data, { status: 200, headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' } });
    }
    if (req.method === 'PUT') {
      if (!validId(snap) || !/^\d+$/.test(part || '') || +part >= MAX_PARTS) return json(400, { error: '잘못된 요청' });
      const buf = await req.arrayBuffer();
      if (buf.byteLength > MAX_PART) return json(413, { error: '조각이 너무 큽니다.' });
      await store.set(`snap/${snap}/${part}`, buf);
      return json(200, { ok: true });
    }
    if (req.method === 'POST' && url.searchParams.get('commit')) {
      const meta = await req.json();
      if (!validId(meta.snapId) || !(meta.parts > 0 && meta.parts <= MAX_PARTS)) return json(400, { error: '잘못된 요청' });
      // 모든 조각이 올라왔는지 확인
      for (let i = 0; i < meta.parts; i++) {
        const m = await store.getMetadata(`snap/${meta.snapId}/${i}`);
        if (!m) return json(400, { error: `조각 ${i}이(가) 없습니다. 다시 올려 주세요.` });
      }
      const prev = await store.get('meta', { type: 'json' });
      await store.setJSON('meta', { snapId: meta.snapId, parts: meta.parts, size: meta.size, ts: meta.ts || Date.now(), device: String(meta.device || '').slice(0, 100), includesKeys: !!meta.includesKeys });
      // 이전 스냅샷 및 남은 찌꺼기 삭제
      const { blobs } = await store.list({ prefix: 'snap/' });
      for (const b of blobs) if (!b.key.startsWith(`snap/${meta.snapId}/`)) await store.delete(b.key);
      return json(200, { ok: true, replaced: prev?.snapId || null });
    }
    return json(405, { error: '허용되지 않은 요청' });
  } catch (e) {
    console.error('sync error', e?.name); // 데이터 내용은 로그에 남기지 않음
    return json(500, { error: '동기화 저장소 오류가 발생했습니다.' });
  }
};

export const config = {
  path: '/api/sync',
  rateLimit: { windowLimit: 120, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};

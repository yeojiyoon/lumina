// =============================================================
// Netlify Function — 계정 로그인 + 폰/PC 자동 동기화 (/api/account)
//
// ■ 가장 단순한 방식: 아이디 + 비밀번호
//   - 처음 로그인하면 계정이 자동으로 만들어진다 (사이트당 최대 MAX_ACCOUNTS개, 기본 5개).
//   - 비밀번호는 서버로 보내지 않는다. 브라우저가 비밀번호로 만든
//     "인증값"(PBKDF2)만 보내고, 서버는 그 인증값의 해시만 저장한다.
//   - 저장되는 데이터는 브라우저에서 비밀번호로 암호화(AES-GCM)된 상태라
//     서버(Netlify)에서도 내용을 볼 수 없다. → 비밀번호를 잊으면 복구 불가.
//
//  헤더: x-user: 아이디, x-auth: 인증값(hex)
//  POST /api/account?login=1            → 로그인 (없는 아이디면 계정 생성)
//  GET  /api/account                    → 저장된 스냅샷 정보
//  GET  /api/account?snap=ID&part=N     → 스냅샷 조각 내려받기
//  PUT  /api/account?snap=ID&part=N     → 스냅샷 조각 올리기 (5MB 이하)
//  POST /api/account?commit=1 {meta}    → 업로드 완료 + 이전 스냅샷 삭제
// =============================================================
import { getStore } from '@netlify/blobs';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const MAX_PART = 5 * 1024 * 1024;
const MAX_PARTS = 200;

function json(status, obj) {
  return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}
const sha = (s) => createHash('sha256').update(s).digest('hex');
const validId = (s) => /^[a-z0-9]{6,24}$/.test(s || '');
const normUser = (s) => String(s || '').trim().toLowerCase();

export default async (req) => {
  let user = '';
  try { user = normUser(decodeURIComponent(req.headers.get('x-user') || '')); } catch { /* 잘못된 인코딩 */ }
  const auth = req.headers.get('x-auth') || '';
  if (!/^[a-z0-9가-힣._-]{2,30}$/.test(user)) return json(400, { error: '아이디는 2~30자의 한글·영문 소문자·숫자·._- 로 정해 주세요.' });
  if (!/^[a-f0-9]{64}$/.test(auth)) return json(400, { error: '잘못된 인증 정보입니다.' });

  const store = getStore({ name: 'lumina-accounts', consistency: 'strong' });
  const base = `u/${sha('lumina-user:' + user).slice(0, 32)}/`;
  const url = new URL(req.url);

  try {
    // ---------- 인증 ----------
    const rec = await store.get(base + 'auth', { type: 'json' });
    if (!rec) {
      if (req.method !== 'POST' || !url.searchParams.get('login')) return json(401, { error: '로그인이 필요합니다.' });
      const max = +(process.env.MAX_ACCOUNTS || 5);
      const existing = await store.get('account-count', { type: 'json' });
      if ((existing?.n || 0) >= max) {
        return json(403, { error: `이 사이트에서 만들 수 있는 계정 수(${max}개)를 넘었습니다. 기존 아이디로 로그인하세요.` });
      }
      const salt = randomBytes(16).toString('hex');
      await store.setJSON(base + 'auth', { salt, hash: sha(salt + auth), created: Date.now() });
      await store.setJSON('account-count', { n: (existing?.n || 0) + 1 });
      return json(200, { ok: true, created: true, exists: false });
    }
    const a = Buffer.from(sha(rec.salt + auth), 'hex');
    const b = Buffer.from(rec.hash, 'hex');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return json(401, { error: '아이디 또는 비밀번호가 맞지 않습니다.' });
    }

    const snap = url.searchParams.get('snap');
    const part = url.searchParams.get('part');

    if (req.method === 'POST' && url.searchParams.get('login')) {
      const meta = await store.get(base + 'meta', { type: 'json' });
      return json(200, { ok: true, created: false, exists: !!meta, meta: meta || null });
    }
    if (req.method === 'GET' && !snap) {
      const meta = await store.get(base + 'meta', { type: 'json' });
      return json(200, meta ? { exists: true, meta } : { exists: false });
    }
    if (req.method === 'GET' && snap) {
      if (!validId(snap) || !/^\d+$/.test(part || '')) return json(400, { error: '잘못된 요청' });
      const data = await store.get(`${base}snap/${snap}/${part}`, { type: 'arrayBuffer' });
      if (!data) return json(404, { error: '데이터 조각을 찾을 수 없습니다.' });
      return new Response(data, { status: 200, headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' } });
    }
    if (req.method === 'PUT') {
      if (!validId(snap) || !/^\d+$/.test(part || '') || +part >= MAX_PARTS) return json(400, { error: '잘못된 요청' });
      const buf = await req.arrayBuffer();
      if (buf.byteLength > MAX_PART) return json(413, { error: '조각이 너무 큽니다.' });
      await store.set(`${base}snap/${snap}/${part}`, buf);
      return json(200, { ok: true });
    }
    if (req.method === 'POST' && url.searchParams.get('commit')) {
      const meta = await req.json();
      if (!validId(meta.snapId) || !(meta.parts > 0 && meta.parts <= MAX_PARTS)) return json(400, { error: '잘못된 요청' });
      // 다른 기기가 그 사이에 올렸으면 덮어쓰지 않음 (충돌 → 기기에서 사용자에게 물어봄)
      const prev = await store.get(base + 'meta', { type: 'json' });
      if (prev && meta.baseSnap !== undefined && prev.snapId !== meta.baseSnap) {
        return json(409, { error: '다른 기기에서 먼저 저장했습니다.', meta: prev });
      }
      for (let i = 0; i < meta.parts; i++) {
        if (!(await store.getMetadata(`${base}snap/${meta.snapId}/${i}`))) return json(400, { error: `조각 ${i}이(가) 없습니다. 다시 올려 주세요.` });
      }
      const next = { snapId: meta.snapId, parts: meta.parts, size: meta.size, ts: Date.now(), device: String(meta.device || '').slice(0, 60) };
      await store.setJSON(base + 'meta', next);
      const { blobs } = await store.list({ prefix: base + 'snap/' });
      for (const x of blobs) if (!x.key.startsWith(`${base}snap/${meta.snapId}/`)) await store.delete(x.key);
      return json(200, { ok: true, meta: next });
    }
    return json(405, { error: '허용되지 않은 요청' });
  } catch (e) {
    console.error('account error', e?.name); // 데이터 내용·아이디는 로그에 남기지 않음
    return json(500, { error: '저장소 오류가 발생했습니다. 잠시 뒤 다시 시도하세요.' });
  }
};

export const config = {
  path: '/api/account',
  rateLimit: { windowLimit: 90, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};

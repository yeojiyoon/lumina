// =============================================================
// sync.js — (선택) 클라우드 동기화
// 내 Netlify 사이트의 서버리스 함수(/api/sync)와 Netlify Blobs 저장소를 이용해
// PC ↔ 스마트폰 사이에 전체 데이터를 "올리기/내려받기" 방식으로 옮긴다.
// 접근 토큰(APP_ACCESS_TOKEN)을 아는 사람만 사용할 수 있다.
// =============================================================
import * as store from './store.js';
import { buildBackup, restoreBackup } from './importexport.js';

const CHUNK = 4 * 1024 * 1024; // 4MB (Netlify 함수 요청 크기 제한 6MB 이하로)

function endpoint() {
  const u = store.settings().proxy?.url || '/api/llm';
  return u.replace(/\/llm\/?$/, '/sync');
}
function headers(extra = {}) {
  return { 'x-app-token': store.settings().proxy?.token || '', ...extra };
}

async function check(res) {
  if (res.ok) return res;
  let msg = '';
  try { msg = (await res.json()).error; } catch { /* */ }
  if (res.status === 401) throw new Error('접근 토큰이 올바르지 않습니다. 설정 › API 연결 › 프록시 설정의 토큰을 확인하세요.');
  if (res.status === 404) throw new Error('동기화 서버를 찾을 수 없습니다. Netlify에 배포된 주소에서 사용 중인지 확인하세요.');
  if (res.status === 503) throw new Error(msg || '서버에 APP_ACCESS_TOKEN 환경변수가 설정되지 않았습니다.');
  throw new Error(msg || `동기화 오류 (${res.status})`);
}

export async function cloudInfo() {
  const res = await check(await fetch(endpoint(), { headers: headers() }));
  return res.json();
}

export async function pushToCloud({ includeKeys = false, onProgress } = {}) {
  const backup = await buildBackup({ includeKeys, includeImages: true });
  const bytes = new TextEncoder().encode(JSON.stringify(backup));
  const snapId = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const parts = Math.ceil(bytes.length / CHUNK) || 1;
  for (let i = 0; i < parts; i++) {
    onProgress?.(i, parts);
    await check(await fetch(`${endpoint()}?snap=${snapId}&part=${i}`, {
      method: 'PUT', headers: headers({ 'content-type': 'application/octet-stream' }), body: bytes.slice(i * CHUNK, (i + 1) * CHUNK),
    }));
  }
  const meta = { snapId, parts, size: bytes.length, ts: Date.now(), device: navigator.userAgent.slice(0, 80), includesKeys: includeKeys };
  await check(await fetch(`${endpoint()}?commit=1`, { method: 'POST', headers: headers({ 'content-type': 'application/json' }), body: JSON.stringify(meta) }));
  await store.saveSettings({ sync: { ...store.settings().sync, lastPush: meta.ts } });
  return meta;
}

export async function pullFromCloud({ onProgress } = {}) {
  const info = await cloudInfo();
  if (!info.exists) throw new Error('클라우드에 저장된 데이터가 없습니다.');
  const { snapId, parts, size } = info.meta;
  const buf = new Uint8Array(size);
  let off = 0;
  for (let i = 0; i < parts; i++) {
    onProgress?.(i, parts);
    const res = await check(await fetch(`${endpoint()}?snap=${snapId}&part=${i}`, { headers: headers() }));
    const chunk = new Uint8Array(await res.arrayBuffer());
    buf.set(chunk, off); off += chunk.length;
  }
  const json = JSON.parse(new TextDecoder().decode(buf.subarray(0, off)));
  const r = await restoreBackup(json, 'replace');
  await store.saveSettings({ sync: { ...store.settings().sync, lastPull: Date.now() } });
  return r;
}

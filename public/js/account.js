// =============================================================
// account.js — 아이디/비밀번호 로그인 + 폰·PC 자동 동기화
//
//  - 같은 아이디·비밀번호로 로그인한 기기끼리 데이터가 자동으로 맞춰진다.
//  - 비밀번호는 서버로 보내지 않는다. 비밀번호로 두 가지를 만든다 (PBKDF2):
//      ① 인증값: 서버가 "같은 사람인지" 확인하는 용도
//      ② 암호화 키: 데이터를 이 기기에서 암호화(AES-GCM)하는 용도 → 서버는 내용을 못 봄
//    그래서 API 키까지 함께 동기화해도 서버(Netlify)에는 암호문만 저장된다.
//  - 동작: 바뀐 내용이 생기면 잠시 뒤 자동으로 올리고(debounce),
//          앱을 열거나 다시 볼 때 다른 기기에서 올린 내용이 있으면 불러온다.
//          두 기기에서 동시에 바뀌었으면 어느 쪽을 남길지 물어본다.
// =============================================================
import * as db from './db.js';
import { buildBackup, restoreBackup } from './importexport.js';

const ENDPOINT = '/api/account';
const CHUNK = 4 * 1024 * 1024;
const PUSH_DELAY = 8000;      // 마지막 변경 후 8초 뒤 올리기
const PUSH_MAX_WAIT = 40000;  // 계속 바뀌어도 40초 안에는 한 번 올리기
const STATE_KEY = 'lumina-sync-state';

let acct = null;              // { user, auth, key(base64) }
let cryptoKey = null;
let muted = false;            // 내려받아 복원하는 동안에는 "바뀜" 표시 안 함
let writeSeq = 0;
let timer = null, firstDirtyAt = 0, busy = false;
const listeners = new Set();

// ---------- 상태 (이 기기 전용, localStorage) ----------
function state() { try { return JSON.parse(localStorage.getItem(STATE_KEY)) || {}; } catch { return {}; } }
function setState(patch) { const s = { ...state(), ...patch }; try { localStorage.setItem(STATE_KEY, JSON.stringify(s)); } catch { /* */ } emit(); return s; }
function emit() { listeners.forEach((f) => { try { f(status()); } catch { /* */ } }); }
export function onStatus(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function status() { const s = state(); return { loggedIn: !!acct, user: acct?.user || '', busy, dirty: !!s.dirty, lastSync: s.lastSync || 0, error: s.error || '' }; }
export const isLoggedIn = () => !!acct;

// ---------- 암호 도구 ----------
const te = new TextEncoder(), td = new TextDecoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const normUser = (u) => String(u || '').trim().toLowerCase();

async function deriveSecrets(user, password) {
  const base = await crypto.subtle.importKey('raw', te.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: te.encode('lumina-account:' + user), iterations: 210000, hash: 'SHA-256' }, base, 512));
  const auth = hex(await crypto.subtle.digest('SHA-256', bits.slice(0, 32)));
  return { auth, key: b64(bits.slice(32)) };
}
async function importKey(rawB64) {
  return crypto.subtle.importKey('raw', unb64(rawB64), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function gzip(bytes, decompress = false) {
  if (typeof CompressionStream === 'undefined') return null;
  const s = new Blob([bytes]).stream().pipeThrough(decompress ? new DecompressionStream('gzip') : new CompressionStream('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
// 형식: "LMN1"(4) + 압축여부(1) + iv(12) + 암호문
async function seal(obj) {
  let data = te.encode(JSON.stringify(obj));
  const z = await gzip(data);
  const flag = z ? 1 : 0;
  if (z) data = z;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, cryptoKey, data));
  const out = new Uint8Array(17 + ct.length);
  out.set(te.encode('LMN1'), 0); out[4] = flag; out.set(iv, 5); out.set(ct, 17);
  return out;
}
async function open(bytes) {
  if (td.decode(bytes.slice(0, 4)) !== 'LMN1') throw new Error('알 수 없는 데이터 형식입니다.');
  let data;
  try { data = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(5, 17) }, cryptoKey, bytes.slice(17))); }
  catch { throw new Error('데이터를 풀 수 없습니다. 비밀번호가 바뀌었다면 다시 로그인하세요.'); }
  if (bytes[4] === 1) data = await gzip(data, true);
  return JSON.parse(td.decode(data));
}

// ---------- 서버 요청 ----------
async function api(path = '', init = {}) {
  const res = await fetch(ENDPOINT + path, { ...init, headers: { 'x-user': encodeURIComponent(acct.user), 'x-auth': acct.auth, ...(init.headers || {}) } });
  if (res.ok) return res;
  let body = {};
  try { body = await res.json(); } catch { /* */ }
  const err = new Error(body.error || (res.status === 404 ? '로그인 서버를 찾을 수 없습니다. Netlify에 배포된 주소에서 사용하세요.' : `서버 오류 (${res.status})`));
  err.status = res.status; err.meta = body.meta;
  throw err;
}

// ---------- 로그인 / 로그아웃 ----------
/** 앱 시작 시: 이 기기에 저장된 로그인 정보 불러오기 + 변경 감지 연결 */
export async function init() {
  const row = await db.get('kv', 'account');
  if (row?.value?.user && row.value.auth && row.value.key) {
    acct = row.value;
    cryptoKey = await importKey(acct.key);
  }
  db.onWrite((store, key) => {
    if (muted || !acct) return;
    if (store === 'kv' && key === 'account') return;
    writeSeq++;
    markDirty();
  });
  document.addEventListener('visibilitychange', () => {
    if (!acct) return;
    if (document.visibilityState === 'hidden') { if (state().dirty) push().catch(() => {}); }
    else check({ startup: false }).catch(() => {});
  });
  setInterval(() => { if (acct && document.visibilityState === 'visible' && !busy) check({ startup: false }).catch(() => {}); }, 120000);
  emit();
}

/**
 * 로그인 (없는 아이디면 계정이 새로 만들어짐)
 * @returns {{ created, cloudHasData, meta }}
 */
export async function login(user, password) {
  user = normUser(user);
  if (!/^[a-z0-9가-힣._-]{2,30}$/.test(user)) throw new Error('아이디는 2~30자의 한글·영문 소문자·숫자·._- 로 정해 주세요.');
  if (String(password).length < 6) throw new Error('비밀번호는 6자 이상으로 정해 주세요.');
  const sec = await deriveSecrets(user, password);
  const prev = acct;
  acct = { user, ...sec };
  try {
    const r = await (await api('?login=1', { method: 'POST' })).json();
    cryptoKey = await importKey(sec.key);
    await db.put('kv', { key: 'account', value: acct });
    setState({ lastSnap: null, dirty: false, error: '' });
    return { created: !!r.created, cloudHasData: !!r.exists, meta: r.meta };
  } catch (e) { acct = prev; throw e; }
}

export async function logout() {
  acct = null; cryptoKey = null;
  clearTimeout(timer); timer = null;
  await db.del('kv', 'account');
  try { localStorage.removeItem(STATE_KEY); } catch { /* */ }
  emit();
}

// ---------- 동기화 ----------
function markDirty() {
  const s = state();
  if (!s.dirty) { firstDirtyAt = Date.now(); setState({ dirty: true }); }
  clearTimeout(timer);
  const wait = Math.max(0, Math.min(PUSH_DELAY, (firstDirtyAt || Date.now()) + PUSH_MAX_WAIT - Date.now()));
  timer = setTimeout(() => push().catch(() => {}), wait);
}

/** 이 기기 데이터를 클라우드에 올리기. force: 다른 기기 내용이 있어도 덮어쓰기 */
export async function push({ force = false, onConflict } = {}) {
  if (!acct || busy) return null;
  busy = true; emit();
  const seq = writeSeq;
  try {
    const backup = await buildBackup({ includeKeys: true, includeImages: true });
    const bytes = await seal(backup);
    const snapId = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const parts = Math.ceil(bytes.length / CHUNK) || 1;
    for (let i = 0; i < parts; i++) {
      await api(`?snap=${snapId}&part=${i}`, { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: bytes.slice(i * CHUNK, (i + 1) * CHUNK) });
    }
    const meta = { snapId, parts, size: bytes.length, device: deviceName() };
    if (!force) meta.baseSnap = state().lastSnap || null;
    const r = await (await api('?commit=1', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(meta) })).json();
    setState({ lastSnap: r.meta.snapId, lastSync: Date.now(), dirty: writeSeq !== seq, error: '' });
    if (writeSeq !== seq) markDirty();
    return r.meta;
  } catch (e) {
    if (e.status === 409) { busy = false; emit(); (onConflict || conflictHandler)?.(e.meta); return null; }
    setState({ error: e.message });
    throw e;
  } finally { busy = false; emit(); }
}

/** 클라우드 데이터로 이 기기 데이터를 교체 (끝나면 화면 새로고침) */
export async function pull({ reload = true } = {}) {
  if (!acct) return;
  busy = true; emit();
  try {
    const info = await (await api()).json();
    if (!info.exists) throw new Error('클라우드에 저장된 데이터가 없습니다.');
    const { snapId, parts, size } = info.meta;
    const buf = new Uint8Array(size);
    let off = 0;
    for (let i = 0; i < parts; i++) {
      const chunk = new Uint8Array(await (await api(`?snap=${snapId}&part=${i}`)).arrayBuffer());
      buf.set(chunk, off); off += chunk.length;
    }
    const backup = await open(buf.subarray(0, off));
    muted = true;
    try { await restoreBackup(backup, 'replace'); } finally { muted = false; }
    clearTimeout(timer);
    setState({ lastSnap: snapId, lastSync: Date.now(), dirty: false, error: '' });
    if (reload) setTimeout(() => location.reload(), 300);
  } finally { busy = false; emit(); }
}

/**
 * 다른 기기에서 바뀐 내용이 있는지 확인
 *  - startup: 앱을 열 때 → 이 기기에 안 올린 변경이 없으면 조용히 불러옴
 *  - 실행 중: 바뀐 게 있으면 물어보고 불러옴
 * @returns 'pulled' | 'conflict' | 'asked' | 'pushed' | 'none'
 */
export async function check({ startup = false } = {}) {
  if (!acct || busy) return 'none';
  const info = await (await api()).json();
  const s = state();
  const remoteChanged = info.exists && info.meta.snapId !== s.lastSnap;
  if (remoteChanged && !s.dirty) {
    if (startup) { await pull({ reload: true }); return 'pulled'; }
    if (s.snoozed === info.meta.snapId) return 'none'; // "나중에"를 고른 기록은 다시 묻지 않음
    newerHandler?.(info.meta);
    return 'asked';
  }
  if (remoteChanged && s.dirty) { conflictHandler?.(info.meta); return 'conflict'; }
  if (s.dirty || !info.exists) { await push(); return 'pushed'; }
  return 'none';
}

/** "나중에" — 이 기록에 대해서는 다시 묻지 않기 (이 기기에서 뭔가 바꾸면 그때 어느 쪽을 남길지 물어봄) */
export function snooze(snapId) { setState({ snoozed: snapId }); }

// 화면 쪽에서 연결하는 안내 창 (main.js)
let conflictHandler = null, newerHandler = null;
export function setHandlers({ onConflict, onNewer }) { conflictHandler = onConflict; newerHandler = onNewer; }

function deviceName() {
  const ua = navigator.userAgent;
  if (/iPhone|iPad/.test(ua)) return 'iPhone/iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Mac/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows PC';
  return '기기';
}

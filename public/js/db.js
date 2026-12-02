// =============================================================
// db.js — IndexedDB(브라우저 내장 데이터베이스) 래퍼
// 모든 데이터는 사용자의 브라우저 안에 저장된다. 서버로 전송되지 않는다.
// 앱을 업데이트해도 이 데이터베이스는 유지된다.
// =============================================================

const DB_NAME = 'lumina-db';
// 저장 구조를 바꿀 때만 버전을 올리고 아래 upgrade()에 변경 내용을 추가한다.
// (기존 데이터를 지우지 않도록 항상 "추가"만 할 것)
const DB_VERSION = 1;

export const STORES = [
  'characters', 'worlds', 'personas', 'chats', 'messages',
  'memories', 'images', 'kv', 'usage',
];

let dbPromise = null;

function upgrade(db, oldVersion) {
  // 버전 1: 최초 구조
  if (oldVersion < 1) {
    db.createObjectStore('characters', { keyPath: 'id' });
    db.createObjectStore('worlds', { keyPath: 'id' });
    db.createObjectStore('personas', { keyPath: 'id' });
    db.createObjectStore('chats', { keyPath: 'id' });
    const msgs = db.createObjectStore('messages', { keyPath: 'id' });
    msgs.createIndex('chatId', 'chatId');
    const mem = db.createObjectStore('memories', { keyPath: 'id' });
    mem.createIndex('chatId', 'chatId');
    db.createObjectStore('images', { keyPath: 'id' });
    db.createObjectStore('kv', { keyPath: 'key' }); // 설정 등 키-값
    const usage = db.createObjectStore('usage', { keyPath: 'id' });
    usage.createIndex('ts', 'ts');
  }
  // 예) if (oldVersion < 2) { ...새 저장소/인덱스 추가... }
}

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => upgrade(req.result, e.oldVersion);
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); location.reload(); };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('다른 탭에서 앱이 열려 있어 데이터베이스를 업데이트할 수 없습니다. 다른 탭을 닫고 새로고침해 주세요.'));
  });
  return dbPromise;
}

function reqToPromise(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx(store, mode = 'readonly') {
  const db = await openDB();
  return db.transaction(store, mode).objectStore(store);
}

export async function get(store, key) {
  return reqToPromise((await tx(store)).get(key));
}

export async function getAll(store) {
  return reqToPromise((await tx(store)).getAll());
}

export async function getAllKeys(store) {
  return reqToPromise((await tx(store)).getAllKeys());
}

export async function getAllByIndex(store, index, value) {
  return reqToPromise((await tx(store)).index(index).getAll(value));
}

// 저장·삭제가 일어날 때 알려 주는 연결 고리 (계정 자동 동기화가 "바뀐 내용 있음"을 알기 위해 사용)
let writeHook = null;
export function onWrite(fn) { writeHook = fn; }
const wrote = (store, key) => { try { writeHook?.(store, key); } catch { /* 무시 */ } };

export async function put(store, value) {
  await reqToPromise((await tx(store, 'readwrite')).put(value));
  wrote(store, value?.key ?? value?.id);
  return value;
}

export async function del(store, key) {
  const r = await reqToPromise((await tx(store, 'readwrite')).delete(key));
  wrote(store, key);
  return r;
}

export async function clear(store) {
  const r = await reqToPromise((await tx(store, 'readwrite')).clear());
  wrote(store, null);
  return r;
}

/** 여러 개를 한 번의 트랜잭션으로 저장 (빠르고, 중간 실패 시 전체 취소) */
export async function putMany(store, values) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, 'readwrite');
    const s = t.objectStore(store);
    for (const v of values) s.put(v);
    t.oncomplete = () => { wrote(store, null); resolve(); };
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('저장이 취소되었습니다.'));
  });
}

export async function deleteMany(store, keys) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, 'readwrite');
    const s = t.objectStore(store);
    for (const k of keys) s.delete(k);
    t.oncomplete = () => { wrote(store, null); resolve(); };
    t.onerror = () => reject(t.error);
  });
}

export async function count(store) {
  return reqToPromise((await tx(store)).count());
}

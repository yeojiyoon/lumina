// =============================================================
// store.js — 데이터 읽기/쓰기 (캐릭터, 세계관, 페르소나, 채팅, 메시지, 기억, 이미지, 설정)
// 화면 코드에서는 db.js를 직접 쓰지 않고 이 파일의 함수만 사용한다.
// =============================================================
import * as db from './db.js';
import { uid, clone } from './utils.js';

// ---------- 이벤트: 데이터가 바뀌면 화면이 다시 그려지도록 알림 ----------
const listeners = new Set();
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function emit(type, detail) { for (const fn of listeners) { try { fn(type, detail); } catch (e) { console.error(e); } } }

// =============================================================
// 기본 설정값
// =============================================================
export const DEFAULT_MAIN_PROMPT =
`당신은 끝나지 않는 황혼에 잠긴 다크 판타지 세계에서 {{user}}와 함께 이야기를 만들어 가는 롤플레이 파트너입니다. {{char}}을(를) 연기하세요.
[출력 형식]
- 행동·표정·지문·속마음은 *별표*로 감싸고, 대사는 따옴표 없이 그대로 씁니다. 예: *책을 덮으며* 왔어? 기다리고 있었어. *살짝 웃는다*
- 이름, "응답:", 해설 같은 머리말 없이 바로 본문만 씁니다.
- 길이: 한 번에 2~3문단 이내로 쓰고, 문장은 항상 끝까지 맺습니다. 가벼운 대화나 빠르게 주고받는 장면에서는 한두 문장의 짧은 답이 더 좋습니다. 묘사를 길게 늘어놓지 말고 {{user}}가 반응할 차례를 남기세요.
- 특별한 요청이 없으면 한국어로 씁니다.
[연기]
- {{char}}의 성격·말투·가치관·관계를 일관되게 유지하고, {{user}}의 대사·행동·생각은 대신 쓰지 마세요.
- 빛바랜 금빛 하늘, 폐허, 잿불의 쓸쓸하고 장엄한 분위기 속에서도 사람 사이의 따뜻한 순간을 놓치지 마세요.
- 인물의 비밀은 쉽게 털어놓지 말고 호감도와 상황에 따라 조금씩 드러내세요. 이미 일어난 사건과 모순되지 않게 이어가세요.
[관계]
- 성인 인물과의 관계는 적대·우정·연애 어디로든 대화 흐름에 따라 자연스럽게 발전할 수 있습니다. 남성끼리(BL)·여성끼리(GL)의 연애도 이성 간과 똑같이 자연스럽게 다룹니다. 호감도가 낮을 때 갑자기 연애 감정을 드러내지는 마세요.
- 어린아이 인물은 어떤 경우에도 연애 대상이 아닙니다.`;

// 이전 버전의 기본 지침(사용자가 고치지 않았다면 새 기본값으로 교체)
const OLD_DEFAULT_PROMPTS = ['당신은 사용자와 함께', '당신은 끝나지 않는 황혼에 잠긴 다크 판타지 세계에서 {{user}}와 함께 이야기를 만들어 가는 롤플레이 파트너입니다. {{char}}을(를) 연기하세요.\n- {{char}}의 성격'];
// 바로 이전 버전(4)의 기본 지침: 고치지 않았다면 새 기본값으로 교체
const PREV_DEFAULT = DEFAULT_MAIN_PROMPT.replace("- 길이: 한 번에 2~3문단 이내로 쓰고, 문장은 항상 끝까지 맺습니다. 가벼운 대화나 빠르게 주고받는 장면에서는 한두 문장의 짧은 답이 더 좋습니다. 묘사를 길게 늘어놓지 말고 {{user}}가 반응할 차례를 남기세요.\n- 특별한 요청이 없으면 한국어로 씁니다.", "- 특별한 요청이 없으면 한국어로, 짧고 생생하게 (1~3문단).");
const isOldDefault = (t) => OLD_DEFAULT_PROMPTS.some((p) => t.startsWith(p)) || t === DEFAULT_MAIN_PROMPT.split('\n[관계]')[0] || t === PREV_DEFAULT || t === PREV_DEFAULT.split('\n[관계]')[0];

export const SETTINGS_SCHEMA = 5;

export const DEFAULT_SETTINGS = {
  schema: SETTINGS_SCHEMA,
  theme: 'dark',              // dark(황혼) | light(양피지) | system
  accent: 'gold',
  fontSize: 16,
  bubbleStyle: 'bubble',      // bubble | flat | novel
  animations: true,
  enterToSend: true,
  showAvatars: true,
  defaultPersonaId: '',
  gen: {
    providerId: '',
    model: '',
    temperature: 0.9,
    maxTokens: 1200,          // 답변 길이는 지침으로 조절하고, 이 값은 중간에 끊기지 않을 만큼 넉넉하게
    topP: 1,
    contextTokens: 32000,     // 모델이 받을 수 있는 최대 입력 길이(대략)
    historyTokens: 4000,      // 최근 대화에 사용할 토큰 예산 (비용 절약)
    maxHistoryMessages: 40,
    stream: true,
  },
  memory: {
    autoSummary: true,
    summarizeBatch: 20,       // 프롬프트에서 밀려난 메시지가 이 개수 이상 쌓이면 자동 요약
    summaryProviderId: '',    // 비워두면 대화 모델과 동일
    summaryModel: '',
    extractMemories: true,
    maxRetrieved: 6,
  },
  lorebook: { scanDepth: 4, budgetTokens: 1000 },
  prompt: { main: DEFAULT_MAIN_PROMPT, extra: '', length: 'normal', reminder: true }, // length: 답변 길이(short|normal|long), reminder: 마지막 메시지에 형식 확인 문구 붙이기
  // 0 = 제한 없음. monthlyBudgetUSD는 예전 버전 호환용 (원화 예산이 있으면 원화 우선)
  // 소리: 배경음악·효과음 (audio.js)
  audio: { on: true, master: 0.8, bgm: 0.45, sfx: 0.7, track: 'auto', typing: true },
  limits: { dailyRequests: 0, monthlyBudgetUSD: 0, monthlyBudgetKRW: 0, krwPerUsd: 1450, fallback: { providerId: '', model: '' } },
  proxy: { url: '/api/llm', token: '' },
  sync: { lastPush: 0, lastPull: 0 },
  lock: { enabled: false, pinHash: '' },
  prices: {},                 // { "제공업체ID::모델ID": { in: USD/1M, out: USD/1M } }
};

// 설정은 자주 읽으므로 메모리에 캐시
let settingsCache = null;

function deepMerge(base, over) {
  const out = clone(base);
  for (const [k, v] of Object.entries(over || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object' && !Array.isArray(out[k])) {
      out[k] = deepMerge(out[k], v);
    } else out[k] = v;
  }
  return out;
}

export async function loadSettings() {
  const row = await db.get('kv', 'settings');
  settingsCache = deepMerge(DEFAULT_SETTINGS, row?.value || {});
  // 버전 2: 다크 판타지 테마 + 비용 절감 기본값으로 한 번만 전환
  const oldSchema = row?.value?.schema || 1;
  if (oldSchema < SETTINGS_SCHEMA && row) {
    settingsCache = deepMerge(settingsCache, {
      schema: SETTINGS_SCHEMA, bubbleStyle: 'bubble',
      prompt: { main: isOldDefault(settingsCache.prompt.main) ? DEFAULT_MAIN_PROMPT : settingsCache.prompt.main },
    });
  }
  if (oldSchema < 2 && row) {
    settingsCache = deepMerge(settingsCache, {
      theme: 'dark', accent: 'gold',
      gen: { maxTokens: Math.min(settingsCache.gen.maxTokens, 800), historyTokens: Math.min(settingsCache.gen.historyTokens, 4000), maxHistoryMessages: 40 },
      memory: { summarizeBatch: 20, maxRetrieved: 6 }, lorebook: { scanDepth: 4, budgetTokens: 1000 },
    });
  }
  // 버전 5: 최대 출력 800 → 1200 (짧은 답은 지침으로, 문장 중간 끊김 방지)
  if (oldSchema < 5 && row && settingsCache.gen.maxTokens <= 800) settingsCache = deepMerge(settingsCache, { gen: { maxTokens: 1200 } });
  if (oldSchema < SETTINGS_SCHEMA && row) await db.put('kv', { key: 'settings', value: settingsCache });
  return settingsCache;
}
export function settings() { return settingsCache || DEFAULT_SETTINGS; }
export async function saveSettings(patch) {
  settingsCache = deepMerge(settings(), patch);
  await db.put('kv', { key: 'settings', value: settingsCache });
  emit('settings', settingsCache);
  return settingsCache;
}

// ---------- API 제공업체 (API 키 포함 → 백업에서 기본 제외) ----------
let providersCache = null;
export async function loadProviders() {
  const row = await db.get('kv', 'providers');
  providersCache = row?.value || [];
  return providersCache;
}
export function providers() { return providersCache || []; }
export function getProvider(id) { return providers().find((p) => p.id === id) || null; }
export async function saveProviders(list) {
  providersCache = list;
  await db.put('kv', { key: 'providers', value: list });
  emit('providers', list);
}
export async function upsertProvider(p) {
  const list = providers().slice();
  const i = list.findIndex((x) => x.id === p.id);
  if (i >= 0) list[i] = p; else list.push(p);
  await saveProviders(list);
  return p;
}
export async function deleteProvider(id) {
  await saveProviders(providers().filter((p) => p.id !== id));
}

// =============================================================
// 기본 엔티티 생성
// =============================================================
export function newCharacter(partial = {}) {
  const now = Date.now();
  return {
    id: uid(), name: '새 캐릭터', avatar: '', tagline: '',
    basic: '', appearance: '', personality: '', speech: '',
    background: '', values: '', relationship: '', knowledge: '',
    greeting: '', altGreetings: [], examples: '', instructions: '',
    tags: [], worldIds: [], bg: '',
    modelOverride: null,       // { providerId, model, temperature, maxTokens }
    favorite: false, createdAt: now, updatedAt: now,
    ...partial,
  };
}

// 세계관 항목: mode 'always' = 항상 포함, 'relevant' = "이름: 설명" 줄 중 대화에 언급된 것만 포함
export const WORLD_FIELDS = [
  { key: 'description', label: '세계관 설명', mode: 'always', hint: '이 세계를 한두 문단으로 요약' },
  { key: 'era', label: '시대적 배경', mode: 'always', hint: '예: 마법과 증기기관이 공존하는 19세기풍 대륙' },
  { key: 'rules', label: '사회적 규칙', mode: 'always', hint: '신분제, 금기, 마법 법칙 등' },
  { key: 'places', label: '주요 장소', mode: 'relevant', hint: '한 줄에 하나씩 "장소명: 설명"' },
  { key: 'nations', label: '국가 및 조직', mode: 'relevant', hint: '"이름: 설명"' },
  { key: 'history', label: '역사 및 주요 사건', mode: 'relevant', hint: '"사건명: 설명"' },
  { key: 'figures', label: '등장인물', mode: 'relevant', hint: '"이름/별칭: 설명"' },
  { key: 'relations', label: '등장인물 간 관계', mode: 'relevant', hint: '"A-B: 관계 설명" (A 또는 B가 언급되면 포함)' },
  { key: 'terms', label: '특별한 용어 및 설정', mode: 'relevant', hint: '"용어: 뜻"' },
];

export function newWorld(partial = {}) {
  const now = Date.now();
  const w = { id: uid(), name: '새 세계관', cover: '', fieldModes: {}, entries: [], enabled: true, createdAt: now, updatedAt: now };
  for (const f of WORLD_FIELDS) { w[f.key] = ''; w.fieldModes[f.key] = f.mode; }
  return { ...w, ...partial };
}

export function newLoreEntry(partial = {}) {
  return { id: uid(), title: '', keys: [], content: '', enabled: true, constant: false, priority: 50, ...partial };
}

export function newPersona(partial = {}) {
  const now = Date.now();
  return {
    id: uid(), name: '나', avatar: '', gender: '', age: '', status: '', origin: '', speech: '', secret: '', appearance: '',
    personality: '', background: '', relationship: '', other: '',
    createdAt: now, updatedAt: now, ...partial,
  };
}

export function newChat(partial = {}) {
  const now = Date.now();
  return {
    id: uid(), title: '', characterIds: [], personaId: '', worldIds: [],
    modelOverride: null, bg: '',
    group: { maxSpeakers: 3 }, // 그룹 채팅: 한 번의 응답에서 말할 수 있는 최대 인물 수 (누가 말할지는 AI가 정함)
    summary: { text: '', coveredCount: 0, updatedAt: 0 },
    lastWindowStart: 0,
    authorNote: '',
    preview: '', pinned: false,
    createdAt: now, updatedAt: now,
    ...partial,
  };
}

export function newMessage(partial = {}) {
  const now = Date.now();
  return {
    id: uid(), chatId: '', role: 'user', characterId: '', personaId: '',
    swipes: [{ content: '', createdAt: now }], swipeIndex: 0,
    order: now, createdAt: now,
    ...partial,
  };
}
export function msgText(m) { return m?.swipes?.[m.swipeIndex ?? 0]?.content ?? ''; }

// =============================================================
// 일반 CRUD
// =============================================================
export const list = (store) => db.getAll(store);
export const getOne = (store, id) => db.get(store, id);
export async function save(store, obj) {
  obj.updatedAt = Date.now();
  await db.put(store, obj);
  emit(store, obj);
  return obj;
}

export async function listCharacters() {
  return (await db.getAll('characters')).sort((a, b) => (b.favorite - a.favorite) || (b.updatedAt - a.updatedAt));
}
export async function listWorlds() { return (await db.getAll('worlds')).sort((a, b) => b.updatedAt - a.updatedAt); }
export async function listPersonas() { return (await db.getAll('personas')).sort((a, b) => a.createdAt - b.createdAt); }
export async function listChats() {
  return (await db.getAll('chats')).sort((a, b) => (b.pinned - a.pinned) || (b.updatedAt - a.updatedAt));
}

export async function getMessages(chatId) {
  const arr = await db.getAllByIndex('messages', 'chatId', chatId);
  return arr.sort((a, b) => a.order - b.order);
}
export async function saveMessage(m) { await db.put('messages', m); return m; }
export async function deleteMessages(ids) { await db.deleteMany('messages', ids); }

export async function getMemories(chatId) {
  const arr = await db.getAllByIndex('memories', 'chatId', chatId);
  return arr.sort((a, b) => (b.pinned - a.pinned) || (a.createdAt - b.createdAt));
}
export async function saveMemory(m) { await db.put('memories', m); emit('memories', m); return m; }
export async function deleteMemory(id) { await db.del('memories', id); emit('memories', { id }); }

/** 채팅방 삭제: 메시지와 기억도 함께 삭제 */
export async function deleteChat(chatId) {
  const msgs = await db.getAllByIndex('messages', 'chatId', chatId);
  await db.deleteMany('messages', msgs.map((m) => m.id));
  const mems = await db.getAllByIndex('memories', 'chatId', chatId);
  await db.deleteMany('memories', mems.map((m) => m.id));
  const chat = await db.get('chats', chatId);
  if (chat?.bg) await deleteImage(chat.bg);
  await db.del('chats', chatId);
  emit('chats', { id: chatId, deleted: true });
}

export async function deleteCharacter(id) {
  const c = await db.get('characters', id);
  if (c?.avatar) await deleteImage(c.avatar);
  if (c?.bg) await deleteImage(c.bg);
  await db.del('characters', id);
  emit('characters', { id, deleted: true });
}
export async function deleteWorld(id) {
  const w = await db.get('worlds', id);
  if (w?.cover) await deleteImage(w.cover);
  await db.del('worlds', id);
  // 캐릭터의 소속 정보에서도 제거
  for (const c of await db.getAll('characters')) {
    if (c.worldIds?.includes(id)) { c.worldIds = c.worldIds.filter((x) => x !== id); await db.put('characters', c); }
  }
  emit('worlds', { id, deleted: true });
}
export async function deletePersona(id) {
  const p = await db.get('personas', id);
  if (p?.avatar) await deleteImage(p.avatar);
  await db.del('personas', id);
  emit('personas', { id, deleted: true });
}

// =============================================================
// 이미지 (Blob으로 IndexedDB에 저장, 화면 표시용 URL은 캐시)
// =============================================================
const urlCache = new Map();
export async function saveImage(blob) {
  const id = 'img-' + uid();
  await db.put('images', { id, blob, type: blob.type, createdAt: Date.now() });
  return id;
}
export async function getImageURL(id) {
  if (!id) return '';
  if (urlCache.has(id)) return urlCache.get(id);
  const row = await db.get('images', id);
  if (!row) return '';
  const url = URL.createObjectURL(row.blob);
  urlCache.set(id, url);
  return url;
}
export function cachedImageURL(id) { return urlCache.get(id) || ''; }
export async function deleteImage(id) {
  if (!id) return;
  if (urlCache.has(id)) { URL.revokeObjectURL(urlCache.get(id)); urlCache.delete(id); }
  await db.del('images', id);
}
/** 여러 이미지를 미리 불러와 캐시 (목록 화면 등에서 사용) */
export async function preloadImages(ids) {
  await Promise.all([...new Set(ids.filter(Boolean))].map((id) => getImageURL(id)));
}
/** 어디에서도 쓰이지 않는 이미지 정리 */
export async function cleanupOrphanImages() {
  const used = new Set();
  for (const c of await db.getAll('characters')) { used.add(c.avatar); used.add(c.bg); }
  for (const p of await db.getAll('personas')) used.add(p.avatar);
  for (const w of await db.getAll('worlds')) used.add(w.cover);
  for (const ch of await db.getAll('chats')) used.add(ch.bg);
  const s = settings();
  used.add(s.globalBg);
  const gm = await db.get('kv', 'gameMods'); // 내장 인물 초상화
  for (const m of Object.values(gm?.value?.chars || {})) { used.add(m.avatar); used.add(m.bg); }
  const keys = await db.getAllKeys('images');
  const orphans = keys.filter((k) => !used.has(k));
  for (const k of orphans) { if (urlCache.has(k)) { URL.revokeObjectURL(urlCache.get(k)); urlCache.delete(k); } }
  if (orphans.length) await db.deleteMany('images', orphans);
  return orphans.length;
}

// =============================================================
// 사용량 기록 (토큰, 비용)
// =============================================================
export async function logUsage(entry) {
  const row = { id: uid(), ts: Date.now(), ...entry };
  await db.put('usage', row);
  emit('usage', row);
  return row;
}
export async function listUsage() { return (await db.getAll('usage')).sort((a, b) => b.ts - a.ts); }
export async function clearUsage() { await db.clear('usage'); emit('usage', null); }

// =============================================================
// game/state.js — 모험 진행 상태 (레벨, 코인, 인벤토리, 호감도, 위치, 장(章) 진행)
// 모든 계산은 기기 안에서만 이루어진다 (AI 호출 없음 → 비용 0)
// =============================================================
import * as db from '../db.js';
import { emit } from '../store.js';
import { content, item, chapter } from './content.js';

export const START_REGIONS = ['lumenhold', 'mistwood', 'saltroad'];
const DEFAULT = () => ({
  started: false, level: 1, xp: 0, hp: 60, mp: 20, coins: 80,
  inv: { 'potion-s': 3, 'ether-s': 1, 'g-cookie': 1 },
  equip: { weapon: 'w-staff', armor: 'a-robe', accessory: null },
  location: 'lumenhold', visited: ['lumenhold'], bosses: [], chapter: 1,
  affection: {}, met: ['narrator', 'kaya'], metMinors: [], companion: null,
  stats: { kills: 0, battles: 0, deaths: 0, gifts: 0 }, giftLog: {}, lastChatId: '', flags: {}, skills: [],
});

let S = null;
export async function loadGame() {
  const row = await db.get('kv', 'game');
  S = { ...DEFAULT(), ...(row?.value || {}) };
  return S;
}
export function game() { return S || DEFAULT(); }
export async function saveGame() {
  await db.put('kv', { key: 'game', value: S });
  emit('game', S);
}
export async function resetGame() {
  S = DEFAULT();
  await saveGame();
}

// ---------- 능력치 ----------
export const MAX_LEVEL = 30;
export const xpNeeded = (lv) => Math.round(25 * Math.pow(lv, 1.6));

function equipBonus() {
  const b = { atk: 0, def: 0, mag: 0, hp: 0, mp: 0, burn: false };
  for (const id of Object.values(game().equip)) {
    const it = id && item(id);
    if (!it) continue;
    for (const k of ['atk', 'def', 'mag', 'hp', 'mp']) b[k] += it.effect[k] || 0;
    if (it.effect.burn) b.burn = true;
  }
  return b;
}
export function stats() {
  const g = game(), L = g.level, b = equipBonus();
  return {
    level: L,
    maxHp: Math.round(60 + (L - 1) * 14 + b.hp),
    maxMp: Math.round(20 + (L - 1) * 5 + b.mp),
    atk: Math.round(6 + (L - 1) * 2.2 + b.atk),
    def: Math.round(3 + (L - 1) * 1.5 + b.def),
    mag: Math.round(6 + (L - 1) * 2.4 + b.mag),
    burn: b.burn,
  };
}
export function clampVitals() {
  const s = stats(), g = game();
  g.hp = Math.max(0, Math.min(g.hp, s.maxHp));
  g.mp = Math.max(0, Math.min(g.mp, s.maxMp));
}

/** 경험치 획득 → 레벨업 횟수 반환 */
export function gainXp(n) {
  const g = game();
  let ups = 0;
  g.xp += n;
  while (g.level < MAX_LEVEL && g.xp >= xpNeeded(g.level)) {
    g.xp -= xpNeeded(g.level);
    g.level++; ups++;
  }
  if (ups) { const s = stats(); g.hp = s.maxHp; g.mp = s.maxMp; }
  return ups;
}

// ---------- 코인 / 인벤토리 ----------
export function addCoins(n) { const g = game(); g.coins = Math.max(0, Math.round(g.coins + n)); }
export function addItem(id, qty = 1) {
  const g = game();
  g.inv[id] = (g.inv[id] || 0) + qty;
  if (g.inv[id] <= 0) delete g.inv[id];
}
export const hasItem = (id) => (game().inv[id] || 0) > 0;
export function inventoryList(type = null) {
  return Object.entries(game().inv).map(([id, qty]) => ({ it: item(id), qty })).filter((x) => x.it && (!type || x.it.type === type));
}
export function equipItem(id) {
  const it = item(id);
  if (!it || !hasItem(id)) return false;
  const slot = it.type;
  const prev = game().equip[slot];
  if (prev) addItem(prev, 1);
  addItem(id, -1);
  game().equip[slot] = id;
  clampVitals();
  return true;
}
export function unequip(slot) {
  const prev = game().equip[slot];
  if (!prev) return;
  addItem(prev, 1);
  game().equip[slot] = null;
  clampVitals();
}
/** 소모품 사용 (전투 밖) */
export function useItem(id) {
  const it = item(id);
  if (!it || it.type !== 'consumable' || !hasItem(id)) return null;
  const g = game(), s = stats(), e = it.effect;
  if (e.hp) g.hp = Math.min(s.maxHp, g.hp + e.hp);
  if (e.mp) g.mp = Math.min(s.maxMp, g.mp + e.mp);
  if (e.mpFull) g.mp = s.maxMp;
  addItem(id, -1);
  return it;
}

// ---------- 지역 / 장(章) ----------
export function unlockedRegions() {
  const g = game();
  const set = new Set(START_REGIONS);
  for (const ch of content().chapters) if (ch.n < g.chapter) for (const r of ch.unlock) set.add(r);
  return set;
}
export function canTravel(regionId) {
  const g = game();
  if (!unlockedRegions().has(regionId)) return false;
  if (g.visited.includes(regionId)) return true;
  // 처음 가는 곳은 이미 가 본 곳과 연결되어 있어야 함
  return content().regions.some((r) => g.visited.includes(r.id) && r.links.includes(regionId));
}
export function travel(regionId) {
  if (!canTravel(regionId)) return false;
  const g = game();
  g.location = regionId;
  if (!g.visited.includes(regionId)) g.visited.push(regionId);
  return true;
}
/** 보스 처치 → 해당 장의 보스면 다음 장으로 */
export function defeatBoss(regionId) {
  const g = game();
  if (!g.bosses.includes(regionId)) g.bosses.push(regionId);
  const ch = chapter(g.chapter);
  if (ch.boss === regionId && g.chapter < content().chapters.length) { g.chapter++; return true; }
  return false;
}

// ---------- 호감도 ----------
export const AFF_LEVELS = [
  { min: -100, label: '적대', desc: '{{user}}를 적대하고 차갑게 밀어낸다' },
  { min: -30, label: '경계', desc: '{{user}}를 경계하고 거리를 둔다' },
  { min: 0, label: '낯섦', desc: '아직 {{user}}를 잘 모른다. 예의상 대한다' },
  { min: 15, label: '아는 사이', desc: '{{user}}에게 조금 익숙해졌다' },
  { min: 30, label: '호감', desc: '{{user}}를 좋게 보고 친근하게 대한다' },
  { min: 45, label: '친밀', desc: '{{user}}를 믿을 만한 동료로 여기고 개인적인 이야기도 조금 한다' },
  { min: 60, label: '신뢰', desc: '{{user}}를 깊이 신뢰한다. 숨겨 온 고민을 털어놓을 수 있다. 대화 흐름에 따라 설렘이나 연정이 싹틀 수 있다' },
  { min: 80, label: '깊은 유대', desc: '{{user}}는 가장 소중한 사람이다. 비밀도 나눌 수 있다. 관계의 성격(깊은 우정 또는 연인)은 지금까지의 대화 흐름을 따른다' },
];
/** 호감도 (처음 만났을 때의 기본값은 인물마다 다를 수 있음: 예) 처음부터 적대적인 인물) */
export const aff = (id) => game().affection[id] ?? (content().charMap.get(id)?.startAff || 0);
export function affLevel(v) { let l = AFF_LEVELS[0]; for (const x of AFF_LEVELS) if (v >= x.min) l = x; return l; }
export function addAff(id, delta) {
  const g = game();
  g.affection[id] = Math.max(-100, Math.min(100, Math.round(aff(id) + delta)));
  return g.affection[id];
}

// ---------- 만남 ----------
export const isMet = (id) => game().met.includes(id);
export function markMet(id) {
  const g = game();
  if (g.met.includes(id)) return false;
  g.met.push(id);
  return true;
}
export const isMinorMet = (id) => game().metMinors.includes(id);
export function markMinorMet(id) {
  const g = game();
  if (g.metMinors.includes(id)) return false;
  g.metMinors.push(id);
  return true;
}
/** 지금 만날 수 있는 인물인가 (등장 장 도달) */
export function charAvailable(c) { return (c.chapter || 1) <= game().chapter; }

/** 관계 공개 여부: 숨은 관계는 두 사람 중 한 명의 호감도가 50 이상이면 공개 */
export function relationVisible([a, b, , hidden]) {
  if (!isMet(a) || !isMet(b)) return false;
  return !hidden || aff(a) >= 50 || aff(b) >= 50;
}

// ---------- 선물 ----------
export function giftReaction(charId, itemId) {
  const c = content().charMap.get(charId);
  const it = item(itemId);
  if (!c || !it?.gift) return { delta: 1, kind: 'neutral' };
  const g = game();
  const today = new Date().toDateString();
  const log = g.giftLog[charId]?.day === today ? g.giftLog[charId] : { day: today, n: 0 };
  let base = 2, kind = 'neutral';
  if (c.gifts?.love?.includes(it.gift)) { base = 8; kind = 'love'; }
  else if (c.gifts?.like?.includes(it.gift)) { base = 4; kind = 'like'; }
  else if (c.gifts?.hate?.includes(it.gift)) { base = -6; kind = 'hate'; }
  const mult = [1, 0.5, 0.25][Math.min(log.n, 2)];
  const delta = base > 0 ? Math.max(1, Math.round(base * mult)) : base;
  return { delta, kind, log };
}
export function giveGift(charId, itemId) {
  if (!hasItem(itemId)) return null;
  const r = giftReaction(charId, itemId);
  addItem(itemId, -1);
  addAff(charId, r.delta);
  const g = game();
  g.giftLog[charId] = { day: r.log.day, n: r.log.n + 1 };
  g.stats.gifts++;
  return r;
}

// =============================================================
// 기술 (스승에게 배운다)
// - 각 스승마다 1→2→3단계로 이어진 계보. 앞 단계를 배워야 다음 단계를 배울 수 있다.
// - 조건: 스승의 호감도(aff), 과제(kills: 몬스터 처치 수 / item: 수업료로 바칠 물건 / chapter: 이야기 진행)
// - 실제 전수는 대화 중 스승이 [[기술 이름]] 신호를 보내면 이루어진다 (코드가 조건을 다시 확인).
// =============================================================
export const SKILLS = [
  // 고트프리트 (페룸 · 검술)
  { id: 'g1', teacher: 'gottfried', school: '페룸 검술', name: '쇠망치 베기', mp: 3, kind: 'damage', stat: 'atk', mult: 1.7, desc: '체중을 실어 내려치는 기본기.', req: { aff: 0 } },
  { id: 'g2', teacher: 'gottfried', school: '페룸 검술', name: '흑철 방진', prev: 'g1', mp: 6, kind: 'guard', desc: '3턴 동안 받는 피해가 절반이 된다.', req: { aff: 25, kills: 5 } },
  { id: 'g3', teacher: 'gottfried', school: '페룸 검술', name: '서약 파쇄', prev: 'g2', mp: 12, kind: 'damage', stat: 'atk', mult: 2.8, desc: '서약을 끊어내듯 내리치는 일격.', req: { aff: 50, kills: 20 } },
  // 세라핀 (솔라리스 · 성화)
  { id: 's1', teacher: 'seraphine', school: '솔라리스 성화', name: '성화의 숨결', mp: 6, kind: 'heal', mult: 2.2, desc: '금빛 불꽃으로 상처를 덮는다.', req: { aff: 10 } },
  { id: 's2', teacher: 'seraphine', school: '솔라리스 성화', name: '정화의 불꽃', prev: 's1', mp: 9, kind: 'damage', mult: 1.6, elem: 'holy', desc: '망령에게 특히 강한 성스러운 불.', req: { aff: 30, item: 'g-tea' } },
  { id: 's3', teacher: 'seraphine', school: '솔라리스 성화', name: '성배의 축복', prev: 's2', mp: 16, kind: 'heal', mult: 4.0, desc: '체력을 크게 회복한다.', req: { aff: 55, chapter: 3 } },
  // 이리스 (녹투르나 · 별)
  { id: 'i1', teacher: 'iris', school: '녹투르나 성술', name: '별똥 화살', mp: 4, kind: 'damage', mult: 1.4, elem: 'cold', desc: '작은 별빛을 쏘아 보낸다.', req: { aff: 5 } },
  { id: 'i2', teacher: 'iris', school: '녹투르나 성술', name: '은빛 환영', prev: 'i1', mp: 8, kind: 'damage', mult: 1.1, stun: 0.55, desc: '환영으로 적을 홀려 한 턴 묶을 수 있다.', req: { aff: 30, item: 'g-candy' } },
  { id: 'i3', teacher: 'iris', school: '녹투르나 성술', name: '유성 낙하', prev: 'i2', mp: 18, kind: 'damage', mult: 2.9, desc: '하늘에서 별을 떨어뜨린다.', req: { aff: 55, chapter: 3 } },
  // 모르텐 (시니스 · 잿빛)
  { id: 'm1', teacher: 'morten', school: '시니스 망령술', name: '재의 손길', mp: 5, kind: 'drain', mult: 1.2, desc: '피해를 주고 그 절반만큼 회복한다.', req: { aff: 10 } },
  { id: 'm2', teacher: 'morten', school: '시니스 망령술', name: '안식의 기도', prev: 'm1', mp: 8, kind: 'damage', mult: 1.3, undead: 2.2, desc: '망령을 잠재우는 기도. 망령에게 큰 피해.', req: { aff: 30, kills: 10 } },
  { id: 'm3', teacher: 'morten', school: '시니스 망령술', name: '잿빛 장송', prev: 'm2', mp: 15, kind: 'damage', mult: 2.3, stun: 0.3, undead: 1.5, desc: '재의 장송곡으로 적을 묶고 태운다.', req: { aff: 60, chapter: 3 } },
  // 냉화 (금서고의 비밀) — 사서 → 잔영 → 학장
  { id: 'c1', teacher: 'eline', school: '냉화', name: '서리 불꽃', mp: 5, kind: 'damage', mult: 1.7, elem: 'cold', desc: '당신만의 차갑고 금빛인 불꽃.', req: { aff: 40, chapter: 2 } },
  { id: 'c2', teacher: 'astra', school: '냉화', name: '냉화의 숨결', prev: 'c1', mp: 10, kind: 'heal', mult: 3.0, desc: '차가운 불이 상처를 얼려 닫는다.', req: { aff: 30, chapter: 4 } },
  { id: 'c3', teacher: 'wilhelm', school: '냉화', name: '새벽의 불씨', prev: 'c2', mp: 24, kind: 'damage', mult: 3.4, elem: 'holy', desc: '아무것도 태우지 않는 불.', req: { aff: 30, chapter: 5 } },
];
export const skill = (id) => SKILLS.find((s) => s.id === id);
export const knownSkills = () => SKILLS.filter((s) => (game().skills || []).includes(s.id));
export const knownSpells = knownSkills; // 이전 이름 호환
export const hasSkill = (id) => (game().skills || []).includes(id);

/** 배울 수 있는지 확인. 반환: { ok, missing: [이유...] } */
export function skillStatus(id) {
  const sk = skill(id), g = game();
  if (!sk) return { ok: false, missing: ['없는 기술'] };
  if (hasSkill(id)) return { ok: false, learned: true, missing: [] };
  const missing = [];
  if (sk.prev && !hasSkill(sk.prev)) missing.push(`먼저 「${skill(sk.prev).name}」을(를) 배워야 함`);
  const r = sk.req || {};
  if (r.chapter && g.chapter < r.chapter) missing.push(`이야기 제${r.chapter}장 이후`);
  if (aff(sk.teacher) < (r.aff || 0)) missing.push(`스승의 호감도 ${r.aff} 이상 (현재 ${aff(sk.teacher)})`);
  if (r.kills && g.stats.kills < r.kills) missing.push(`과제: 몬스터 ${r.kills}마리 처치 (현재 ${g.stats.kills})`);
  if (r.item && !hasItem(r.item)) missing.push(`수업료: '${item(r.item)?.name}' 지참`);
  return { ok: missing.length === 0, missing };
}
/** 기술 습득 (조건 재확인, 수업료 소모). 성공 시 true */
export function learnSkill(id) {
  const st = skillStatus(id);
  if (!st.ok) return false;
  const sk = skill(id), g = game();
  if (sk.req?.item) addItem(sk.req.item, -1);
  g.skills = [...(g.skills || []), id];
  return true;
}
export function unlearnSkill(id) {
  const sk = skill(id), g = game();
  if (!hasSkill(id)) return;
  // 뒤 단계도 함께 제거 (전후 관계 유지)
  for (const s of SKILLS) if (s.prev === id) unlearnSkill(s.id);
  g.skills = g.skills.filter((x) => x !== id);
  if (sk.req?.item) addItem(sk.req.item, 1);
}

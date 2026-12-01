// =============================================================
// game/chars.js — 내장 인물/세계관을 일반 캐릭터·세계관 형식으로 변환
// 내장 인물 ID는 "bi:" 로 시작한다 (예: bi:kaya, bi:m:jack, bi:narrator)
// 화면에는 공개 정보만 표시하고, 숨은 설정은 AI 프롬프트에만 들어간다.
// =============================================================
import * as store from '../store.js';
import { content, charMod, getMods } from './content.js';
import { isMet, isMinorMet, aff, affLevel, charAvailable } from './state.js';

export const WORLD_ID = 'bi:world';
export const isBuiltin = (id) => String(id || '').startsWith('bi:');
export const rawId = (id) => String(id).replace(/^bi:(m:)?/, '');
export const isMinorId = (id) => String(id).startsWith('bi:m:');

/** 내장 주요 인물 → 캐릭터 객체 */
function fromMain(c) {
  const m = charMod('bi:' + c.id);
  return {
    id: 'bi:' + c.id, builtin: true, tier: 'main', raw: c,
    name: c.name, tagline: c.title, avatar: m.avatar || '', bg: m.bg || '',
    basic: c.basic, appearance: c.appearance, personality: c.personality, speech: c.speech,
    background: c.background, values: c.values, relationship: c.relationship, knowledge: c.knowledge,
    greeting: c.greeting, altGreetings: [], examples: c.examples,
    instructions: [c.child ? '이 인물은 어린아이다. 연애적·성적 묘사는 절대 하지 않으며 관계는 보호와 우정에 한정한다.' : '', m.aiNote || ''].filter(Boolean).join('\n'),
    worldIds: [WORLD_ID], tags: [c.house], modelOverride: m.modelOverride || null,
    region: c.region, chapter: c.chapter, hue: c.hue, favorite: false, createdAt: 0, updatedAt: 0,
  };
}
function fromMinor(x) {
  const m = charMod('bi:m:' + x.id);
  return {
    id: 'bi:m:' + x.id, builtin: true, tier: 'minor', raw: x,
    name: x.name, tagline: x.role, avatar: m.avatar || '', bg: '',
    basic: `${x.role}. 주로 ${content().regionMap.get(x.region)?.name || ''}에 있다.`, appearance: x.look, personality: x.line,
    speech: '', background: '', values: '', relationship: '', knowledge: '',
    greeting: `*${x.look}. ${x.name}이(가) 당신을 돌아본다.*`, altGreetings: [], examples: '',
    instructions: m.aiNote || '', worldIds: [WORLD_ID], tags: [], modelOverride: null, region: x.region, chapter: 1,
    favorite: false, createdAt: 0, updatedAt: 0,
  };
}
function narratorChar() {
  const n = content().narrator;
  const m = charMod('bi:narrator');
  return {
    id: 'bi:narrator', builtin: true, tier: 'narrator', narrator: true, raw: n,
    name: n.name, tagline: n.title, avatar: m.avatar || '', bg: '',
    basic: '', appearance: '', personality: '', speech: '', background: '', values: '', relationship: '', knowledge: '',
    greeting: n.greeting, altGreetings: [], examples: '', instructions: [n.instructions, m.aiNote].filter(Boolean).join('\n'),
    worldIds: [WORLD_ID], tags: [], modelOverride: null, region: null, chapter: 1, favorite: false, createdAt: 0, updatedAt: 0,
  };
}

const cache = new Map();
export function builtinChar(id) {
  if (!isBuiltin(id)) return null;
  // 초상화 등 수정사항이 바뀔 수 있어 캐시는 짧게 유지
  if (id === 'bi:narrator') return narratorChar();
  if (isMinorId(id)) { const x = content().minorMap.get(rawId(id)); return x ? fromMinor(x) : null; }
  const c = content().charMap.get(rawId(id));
  return c ? fromMain(c) : null;
}
export const allMains = () => content().characters.map(fromMain);
export const allMinors = () => content().minors.map(fromMinor);

/** 어떤 ID든 캐릭터 객체로 (내장 + 사용자 제작) */
export async function getCharacter(id) {
  if (isBuiltin(id)) return builtinChar(id);
  return store.getOne('characters', id);
}
export async function getCharacters(ids) {
  return (await Promise.all(ids.map(getCharacter))).filter(Boolean);
}
/** 사이드바 등에서 쓸 이름/아바타 맵 */
export async function characterMap() {
  const user = await store.listCharacters();
  const map = new Map(user.map((c) => [c.id, c]));
  map.set('bi:narrator', narratorChar());
  for (const c of allMains()) map.set(c.id, c);
  for (const c of allMinors()) map.set(c.id, c);
  return map;
}

/** 만날 수 있는(만난) 인물 목록 */
export function metMains() { return allMains().filter((c) => isMet(rawId(c.id)) && charAvailable(c)); }
export function metMinors() { return allMinors().filter((c) => isMinorMet(rawId(c.id))); }

// =============================================================
// 내장 세계관 → 로어북 형식 (키워드가 나오면 관련 정보만 프롬프트에 포함)
// =============================================================
export function builtinWorld() {
  const C = content();
  const mods = getMods();
  const entries = [];
  for (const e of C.codex) {
    const pub = mods.codex[e.id] ?? e.public;
    const text = [pub, e.secret].filter(Boolean).join(' ');
    if (!text || !e.keys.length) continue;
    entries.push({ id: e.id, title: e.title, keys: e.keys, content: `${e.title}: ${text}`, enabled: true, constant: false, priority: 60, hidden: !!e.secret });
  }
  for (const e of mods.codexAdded || []) {
    entries.push({ id: e.id, title: e.title, keys: e.keys || [], content: `${e.title}: ${e.public}`, enabled: true, constant: !!e.constant, priority: 70, hidden: false });
  }
  // 주요 인물 한 줄 요약: 대화에 이름이 나오면 다른 인물도 일관되게 언급 가능
  for (const c of C.characters) {
    entries.push({ id: 'ch-' + c.id, title: c.name, keys: [c.name, c.aliases?.[0]].filter((k) => k && k.length >= 2), content: c.brief, enabled: true, constant: false, priority: 50, hidden: true });
  }
  for (const m of C.minors) {
    entries.push({ id: 'mi-' + m.id, title: m.name, keys: [m.name], content: `${m.name}(${m.role}): ${m.line}`, enabled: true, constant: false, priority: 30, hidden: true });
  }
  return {
    id: WORLD_ID, builtin: true, name: C.world.name, enabled: true,
    description: '', era: '', rules: '', places: '', nations: '', history: '', figures: '', relations: '', terms: '',
    fieldModes: {}, entries,
  };
}
export async function getWorld(id) {
  if (id === WORLD_ID) return builtinWorld();
  return store.getOne('worlds', id);
}

/** 화면 표시용 호감도 정보 */
export function affInfo(id) {
  const v = aff(rawId(id));
  return { value: v, level: affLevel(v) };
}

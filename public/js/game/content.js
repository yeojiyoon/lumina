// =============================================================
// game/content.js — 내장 세계관 데이터 해독 + 사용자 수정사항 병합
// 원본 데이터는 content.dat.js에 암호화되어 있어 소스를 열어봐도 스포일러가 보이지 않는다.
// =============================================================
import { DATA } from './content.dat.js';
import * as db from '../db.js';

const KEY = 'lumina::ember-veil::v1';
let C = null;

function decode(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  const k = new TextEncoder().encode(KEY);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i) ^ k[i % k.length] ^ (i * 31 & 255);
  return JSON.parse(new TextDecoder().decode(bytes));
}

export function content() {
  if (!C) {
    C = decode(DATA);
    C.charMap = new Map(C.characters.map((c) => [c.id, c]));
    C.minorMap = new Map(C.minors.map((m) => [m.id, m]));
    C.itemMap = new Map(C.items.map((i) => [i.id, i]));
    C.monsterMap = new Map(C.monsters.map((m) => [m.id, m]));
    C.regionMap = new Map(C.regions.map((r) => [r.id, r]));
  }
  return C;
}

// ---------- 사용자 수정사항 (초상화, 메모, 세계 기록 편집/추가) ----------
let mods = null;
const DEFAULT_MODS = { chars: {}, codex: {}, codexAdded: [] };
export async function loadMods() {
  const row = await db.get('kv', 'gameMods');
  mods = { ...DEFAULT_MODS, ...(row?.value || {}) };
  return mods;
}
export function getMods() { return mods || DEFAULT_MODS; }
export async function saveMods() { await db.put('kv', { key: 'gameMods', value: mods }); }
export function charMod(id) { return getMods().chars[id] || {}; }
export async function setCharMod(id, patch) {
  mods.chars[id] = { ...(mods.chars[id] || {}), ...patch };
  await saveMods();
}

export const item = (id) => content().itemMap.get(id);
export const monster = (id) => content().monsterMap.get(id);
export const region = (id) => content().regionMap.get(id);
export const chapter = (n) => content().chapters.find((c) => c.n === n) || content().chapters[0];

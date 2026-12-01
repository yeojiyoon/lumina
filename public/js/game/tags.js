// =============================================================
// game/tags.js — AI 응답 끝에 붙는 "게임 신호" 처리
//   [[호감 카야 +2]]  [[코인 +20]]  [[전투 회색 안개늑대]]
// 별도의 AI 호출 없이 대화 응답 하나로 게임 상태를 갱신하기 위한 장치 (비용 절감)
// 신호는 화면과 저장된 대화에서 제거되고, 효과만 메시지에 기록된다.
// =============================================================
import { content } from './content.js';
import { addAff, addCoins, game, markMet, charAvailable, SKILLS, skillStatus, learnSkill, unlearnSkill, isMet } from './state.js';
import { isBuiltin, rawId } from './chars.js';

const TAG_RE = /\[\[\s*(호감|코인|전투|기술)\s*([^\]]*?)\s*\]\]/g;

/** 화면 표시용: 완성된 신호와 스트리밍 중 끝에 걸린 미완성 신호 제거 */
export function stripTags(text) {
  return String(text || '').replace(TAG_RE, '').replace(/\[\[[^\]]*\]?$/, '').replace(/\n{3,}/g, '\n\n').trimEnd();
}

/** 이름 → 내장 인물 id */
function findChar(name, chars) {
  const n = name.trim();
  if (!n) return null;
  const pool = [...chars, ...content().characters.map((c) => ({ id: 'bi:' + c.id, name: c.name, raw: c }))];
  for (const c of pool) {
    const aliases = [c.name, ...(c.raw?.aliases || [])];
    if (aliases.some((a) => a && (a === n || n.includes(a) || a.includes(n)) && a.length >= 2)) return c;
  }
  return null;
}

/**
 * 신호 해석
 * @param text AI 원문
 * @param ctx { speaker, characters }
 * @returns effects: [{type:'aff', id, name, delta}, {type:'coin', n}, {type:'battle', monster}]
 */
export function parseTags(text, { speaker, characters = [] } = {}) {
  const effects = [];
  let coinTotal = 0;
  for (const m of String(text || '').matchAll(TAG_RE)) {
    const [, kind, arg] = m;
    if (kind === '호감') {
      const mm = arg.match(/^(.*?)\s*([+-]\s*\d+)\s*$/);
      if (!mm) continue;
      const delta = Math.max(-5, Math.min(5, parseInt(mm[2].replace(/\s/g, ''), 10)));
      let c = mm[1] ? findChar(mm[1], characters) : null;
      if (!c && speaker && !speaker.narrator) c = speaker;
      if (!c || !isBuiltin(c.id) || c.id === 'bi:narrator' || !delta) continue;
      if (effects.some((e) => e.type === 'aff' && e.id === c.id)) continue;
      effects.push({ type: 'aff', id: c.id, name: c.name, delta });
    } else if (kind === '코인') {
      const n = parseInt(arg.replace(/\s/g, ''), 10);
      if (!isNaN(n)) coinTotal += n;
    } else if (kind === '기술') {
      // 스승이 기술을 전수: 화자가 그 기술의 스승이어야 하고(서술자는 스승을 만난 경우), 조건을 만족해야 함
      const name = arg.replace(/[「」『』'"]/g, '').trim();
      const sk = SKILLS.find((x) => x.name === name || name.includes(x.name));
      if (!sk || effects.some((e) => e.type === 'skill')) continue;
      const sid = speaker && rawId(speaker.id);
      const teacherOk = sid === sk.teacher || (speaker?.narrator && isMet(sk.teacher));
      if (teacherOk && skillStatus(sk.id).ok) effects.push({ type: 'skill', id: sk.id, name: sk.name });
    } else if (kind === '전투') {
      if (!effects.some((e) => e.type === 'battle')) effects.push({ type: 'battle', monster: arg.trim() });
    }
  }
  if (coinTotal) effects.push({ type: 'coin', n: Math.max(-50, Math.min(50, coinTotal)) });
  return effects;
}

/** 효과 적용(sign=1) 또는 되돌리기(sign=-1). 전투는 버튼으로 처리하므로 제외 */
export function applyEffects(effects, sign = 1) {
  for (const e of effects || []) {
    if (e.type === 'aff') addAff(rawId(e.id), e.delta * sign);
    if (e.type === 'coin') addCoins(e.n * sign);
    if (e.type === 'skill') { if (sign > 0) learnSkill(e.id); else unlearnSkill(e.id); }
  }
}

/** AI 응답에 등장한 주요 인물을 "만남"으로 기록 */
export function detectMeetings(text) {
  const found = [];
  for (const c of content().characters) {
    if (!charAvailable(c)) continue;
    const keys = [c.name, c.aliases?.[0]].filter((k) => k && k.length >= 2);
    if (keys.some((k) => text.includes(k)) && markMet(c.id)) found.push(c.name);
  }
  return found;
}

/** 메시지의 현재 선택 버전 효과를 동기화 (재생성/버전 변경 시 이전 효과 되돌림) */
export function syncMessageEffects(m) {
  const cur = m.swipeIndex;
  if (m.effApplied === cur) return false;
  if (m.effApplied != null && m.swipes[m.effApplied]) applyEffects(m.swipes[m.effApplied].meta?.effects, -1);
  applyEffects(m.swipes[cur]?.meta?.effects, 1);
  m.effApplied = cur;
  return true;
}
export function revertMessageEffects(m) {
  if (m.effApplied != null && m.swipes[m.effApplied]) applyEffects(m.swipes[m.effApplied].meta?.effects, -1);
  m.effApplied = null;
}

export { game };

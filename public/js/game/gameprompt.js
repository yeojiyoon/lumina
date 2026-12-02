// =============================================================
// game/gameprompt.js — 내장 세계관용 프롬프트 조각
//  static  : 매번 똑같은 내용 (프롬프트 캐싱으로 비용 절감 대상)
//  dynamic : 상황에 따라 바뀌는 내용 (장소, 호감도, 장면 인물)
//  hidden  : 사용자에게 보여 주지 않는 설정 (프롬프트 확인 화면에서 가려짐)
// =============================================================
import { content, region, chapter } from './content.js';
import { game, stats, aff, affLevel, isMet, SKILLS, skillStatus, hasSkill } from './state.js';
import { isBuiltin, rawId } from './chars.js';
import { characterCard } from '../prompt.js';
import { fillVars } from '../utils.js';

/** 이 채팅에 내장 세계관이 관여하는가 */
export function usesBuiltinWorld(characters) {
  return characters.some((c) => isBuiltin(c.id) || (c.worldIds || []).includes('bi:world'));
}

export function gameSections({ characters, speaker, mode, scanText, vars, ensemble = false }) {
  const C = content();
  const g = game();
  const out = [];
  const add = (title, text, o = {}) => { if (text && text.trim()) out.push({ title, text: fillVars(text.trim(), vars), ...o }); };
  const scan = scanText.toLowerCase();

  // ---------- 정적 ----------
  add('세계관 · 카일레스', `${C.world.overview}\n${C.world.terms}\n인물들은 사용자 정보에 적힌 {{user}}의 신분과 출신에 맞게 대한다(신분제 사회의 시선을 반영하되 인물의 성격이 우선). {{user}}가 숨긴 비밀은 인물들이 모르는 것으로 취급한다.\n\n${C.world.hiddenCore}`, { hidden: true, dyn: false, order: 2 });
  if (mode !== 'impersonate') {
    add('게임 신호', `응답 맨 끝에 필요할 때만 아래 신호를 붙이세요. 신호는 사용자에게 보이지 않습니다. 남발하지 마세요.
- [[호감 이름 +N]] : 이번 대화로 그 인물의 {{user}}에 대한 감정이 실제로 변했을 때 (N은 -5~+5, 보통 ±1~2)
- [[코인 +N]] : {{user}}가 정당한 보상(의뢰, 거래 등)을 받을 때만 (최대 50)
- [[전투 몬스터이름]] : 적대적인 괴물과의 싸움이 막 시작될 때 (전투는 게임 시스템이 처리하므로 결과를 서술하지 말 것)
- [[기술 기술이름]] : 스승이 {{user}}에게 기술 전수를 실제로 마쳤을 때만 (아래 '가르칠 수 있는 기술'에 "지금 가르칠 수 있음"으로 표시된 것만)`, { dyn: false, order: 3 });
  }

  // ---------- 동적: 현재 상황 ----------
  const r = region(g.location);
  const ch = chapter(g.chapter);
  const s = stats();
  const hp = `${g.hp}/${s.maxHp}`;
  add('현재 상황', `장소: ${r?.name} — ${r?.ai || ''}
이야기: ${ch.title} — ${ch.aiGuide}
{{user}}: Lv.${g.level}, 체력 ${hp}${g.hp < s.maxHp * 0.35 ? '(크게 다친 상태)' : ''}, 코인 ${g.coins}`, { hidden: true, dyn: true, order: 20 });

  // ---------- 동적: 호감도 ----------
  const inChat = characters.filter((c) => isBuiltin(c.id) && c.tier === 'main').map((c) => c.raw);
  const targets = speaker?.narrator
    ? [...new Set([...(ensemble ? inChat : []), ...C.characters.filter((c) => isMet(c.id) && (scan.includes(c.name.toLowerCase()) || (c.aliases?.[0] && scan.includes(c.aliases[0].toLowerCase()))))])]
    : inChat;
  if (targets.length) {
    add('{{user}}에 대한 호감도', targets.slice(0, 6).map((c) => {
      const v = aff(c.id), l = affLevel(v);
      return `${c.name}: ${v}/100 [${l.label}] ${l.desc}`;
    }).join('\n') + '\n호감도에 맞게 거리감과 말투를 조절하고, 낮은 호감도에서는 비밀을 털어놓지 마세요.', { dyn: true, order: 21 });
  }

  // ---------- 동적: 스승이 가르칠 수 있는 기술 ----------
  const chatTeachers = characters.filter((c) => isBuiltin(c.id)).map((c) => rawId(c.id)).filter((t) => SKILLS.some((k) => k.teacher === t));
  const teacherIds = speaker?.narrator
    ? [...new Set([...(ensemble ? chatTeachers : []), ...[...new Set(SKILLS.map((k) => k.teacher))].filter((t) => isMet(t) && scan.includes((C.charMap.get(t)?.aliases?.[0] || '@@').toLowerCase()))])]
    : chatTeachers;
  for (const t of teacherIds) {
    const tc = C.charMap.get(t);
    const lines = SKILLS.filter((k) => k.teacher === t).map((k) => {
      if (hasSkill(k.id)) return `- ${k.name}: 이미 전수함`;
      const st = skillStatus(k.id);
      if (st.ok) return `- ${k.name}: 지금 가르칠 수 있음 — {{user}}가 가르침을 청하면 짧은 수련 장면을 거쳐 전수하고 응답 끝에 [[기술 ${k.name}]]`;
      if (k.prev && !hasSkill(k.prev)) return `- ${k.name}: 아직 언급하지 말 것 (앞 단계 미습득)`;
      return `- ${k.name}: 아직 가르치지 않음. 조건: ${st.missing.join(', ')} — 조건을 과제나 시험처럼 자연스럽게 제시할 것`;
    });
    add(`${tc.name}이(가) 가르칠 수 있는 기술 (${SKILLS.find((k) => k.teacher === t).school})`, lines.join('\n') + '\n조건을 채우지 못하면 절대 전수하지 말고, 이유를 인물답게 말할 것. 한 번에 한 기술만.', { dyn: true, order: 21.5 });
  }

  // ---------- 서술자 모드: 장면에 등장할 인물 ----------
  if (speaker?.narrator) {
    // 서술자와 인물을 화면에서 구분하기 위한 출력 형식 (앱이 [이름] 줄을 이름표가 붙은 대사로 표시)
    const others = characters.filter((c) => !c.narrator).map((c) => c.name);
    if (!ensemble) add('서술자 출력 형식 (반드시 지킬 것)', `- 너는 인물이 아니라 장면을 비추는 서술자다. 풍경·분위기·사건·주변 인물의 움직임은 *별표* 지문으로 쓴다.
- 다른 인물의 대사는 반드시 새 줄에서 [이름] 대사 형식으로 쓴다. 대괄호 안에는 이름만 짧게 (성 없이 부르는 이름도 됨). 예:
*붉은 갈색 머리의 소녀가 손을 흔들며 달려온다.*
[카야] 야! 거기 신입생! 길 잃었지?
- 이름을 모르는 인물은 [경비병], [낯선 소녀]처럼 쓴다. 대괄호 없는 대사는 쓰지 않는다.
- 서술자 자신의 목소리로 {{user}}에게 말을 걸지 말고, {{user}}의 대사·행동·생각도 쓰지 않는다.${others.length ? `
- 이 채팅방에는 ${others.join(', ')}이(가) 직접 참여해 스스로 말한다. 이 인물의 대사·행동·속마음은 절대 쓰지 말고, 그 인물이 반응할 여지를 남긴 채 장면만 서술한다.` : ''}`, { dyn: true, order: 21.9 });

    const joined = new Set(characters.map((c) => rawId(c.id)));
    const present = C.characters.filter((c) => !joined.has(c.id) && (c.chapter || 1) <= g.chapter && (scan.includes(c.name.toLowerCase()) || (c.aliases?.[0] && scan.includes(c.aliases[0].toLowerCase()))));
    const cards = present.slice(0, 3).map((c) => characterCard({ name: c.name, basic: c.basic, personality: c.personality, speech: c.speech, relationship: c.relationship, knowledge: c.knowledge }, vars, true) + (c.child ? '\n(어린아이: 보호 대상)' : ''));
    if (cards.length) add('이 장면의 주요 인물', cards.join('\n\n'), { hidden: true, dyn: true, order: 22 });
    const nearbyMain = C.characters.filter((c) => c.region === g.location && (c.chapter || 1) <= g.chapter && !present.includes(c)).slice(0, 6);
    const nearbyMinor = C.minors.filter((m) => m.region === g.location).slice(0, 8);
    const roster = [
      ...nearbyMain.map((c) => `- ${c.brief}`),
      ...nearbyMinor.map((m) => `- ${m.name}(${m.role})`),
    ].join('\n');
    add(`${r?.name}에서 마주칠 수 있는 인물`, roster, { hidden: true, dyn: true, order: 23 });
  }
  return out;
}

/** 대화 기록에 남길 전투/선물 등의 사건 문장 */
export function eventNote(text) { return `[${text}]`; }
export { rawId };

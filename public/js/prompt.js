// =============================================================
// prompt.js — AI에게 보낼 프롬프트를 조립하는 곳
//
// 구성 순서 (시스템 프롬프트):
//   1. 기본 지침(롤플레이 규칙)          4. 사용자 페르소나
//   2. 세계관 핵심 설정(항상 포함 항목)   5. 로어북: 대화에 등장한 키워드 관련 설정만
//   3. 캐릭터 설정                        6. 장기 기억: 요약 + 고정 기억 + 관련 기억
//   7. 대화 예시   8. 추가 지침(캐릭터별/채팅방별)
// 그 뒤에 최근 대화를 토큰 예산 안에서 최대한 많이 붙인다.
// → 전체 대화를 매번 보내지 않으므로 대화가 길어져도 비용이 일정하게 유지된다.
// =============================================================
import { ensembleRules, tagName } from './ensemble.js';
import { settings, WORLD_FIELDS, msgText } from './store.js';
import { estimateTokens } from './tokens.js';
import { fillVars } from './utils.js';
import { gameSections, usesBuiltinWorld } from './game/gameprompt.js';

const CHAR_FIELDS = [
  ['basic', '나이 및 기본 정보'], ['appearance', '외형'], ['personality', '성격'],
  ['speech', '말투 및 말버릇'], ['background', '직업 및 배경 이야기'], ['values', '가치관 및 행동 방식'],
  ['relationship', '{{user}}와의 관계'], ['knowledge', '알고 있는 정보'],
];
const PERSONA_FIELDS = [
  ['gender', '성별'], ['age', '나이'], ['status', '신분'], ['origin', '출신 (가문·고향)'], ['appearance', '외형'],
  ['personality', '성격'], ['speech', '말투'], ['background', '배경 이야기'], ['secret', '남들이 모르는 비밀 (인물들은 모름. 서술에서 암시만)'],
  ['relationship', '다른 인물과의 관계'], ['other', '기타'],
];

function block(title, body) {
  body = (body || '').trim();
  return body ? `[${title}]\n${body}` : '';
}

export function characterCard(c, vars, compact = false) {
  const fields = compact ? CHAR_FIELDS.filter(([k]) => ['basic', 'personality', 'speech', 'relationship'].includes(k)) : CHAR_FIELDS;
  const lines = [`이름: ${c.name}`];
  for (const [k, label] of fields) if (c[k]?.trim()) lines.push(`${fillVars(label, vars)}: ${fillVars(c[k].trim(), vars)}`);
  return lines.join('\n');
}

function personaCard(p, vars) {
  const lines = [`이름: ${p.name}`];
  for (const [k, label] of PERSONA_FIELDS) if (p[k]?.trim()) lines.push(`${label}: ${fillVars(p[k].trim(), vars)}`);
  return lines.join('\n');
}

/** 키워드가 텍스트에 포함되어 있는지 (대소문자 무시) */
function hasKey(text, key) {
  const k = key.trim().toLowerCase();
  return k.length > 0 && text.includes(k);
}

/** "이름/별칭: 설명" 형식의 줄에서 키워드 목록 추출 */
function lineKeys(line) {
  const idx = line.search(/[:：]/);
  if (idx <= 0 || idx > 40) return null;
  return line.slice(0, idx).split(/[\/,·\-–]| 와 | 과 /).map((s) => s.trim()).filter((s) => s.length >= 1);
}

/**
 * 세계관/로어북에서 이번 대화에 필요한 정보만 고르기
 * @returns {{ core: string, lore: Array<{title, text, priority}> }}
 */
export function selectWorldInfo(worlds, scanText, vars) {
  const scan = scanText.toLowerCase();
  const coreParts = [];
  const lore = [];
  for (const w of worlds) {
    if (w.enabled === false) continue;
    const parts = [];
    for (const f of WORLD_FIELDS) {
      const val = (w[f.key] || '').trim();
      if (!val) continue;
      const mode = w.fieldModes?.[f.key] || f.mode;
      if (mode === 'always') { parts.push(`${f.label}: ${fillVars(val, vars)}`); continue; }
      if (mode === 'off') continue;
      // 'relevant': 줄 단위로 키워드 검사
      for (const line of val.split('\n').map((l) => l.trim()).filter(Boolean)) {
        const keys = lineKeys(line);
        if (!keys) { lore.push({ title: `${w.name} › ${f.label}`, text: fillVars(line, vars), priority: 40 }); continue; }
        if (keys.some((k) => hasKey(scan, k))) lore.push({ title: `${w.name} › ${f.label}`, text: fillVars(line, vars), priority: 60 });
      }
    }
    if (parts.length) coreParts.push(`세계관: ${w.name}\n${parts.join('\n')}`);
    for (const e of w.entries || []) {
      if (e.enabled === false || !e.content?.trim()) continue;
      if (e.constant || (e.keys || []).some((k) => hasKey(scan, k))) {
        lore.push({ title: `${w.name} › ${e.title || (e.keys || []).join(', ')}`, text: fillVars(e.content.trim(), vars), priority: e.constant ? 100 + (+e.priority || 0) : (+e.priority || 50), hidden: !!e.hidden });
      }
    }
  }
  return { core: coreParts.join('\n\n'), lore };
}

/** 기억 검색: 고정 기억은 항상, 나머지는 최근 대화와 겹치는 키워드가 많은 순 */
export function selectMemories(memories, scanText, max = 8) {
  const scan = scanText.toLowerCase();
  const pinned = memories.filter((m) => m.pinned);
  const scored = memories.filter((m) => !m.pinned).map((m) => {
    let score = 0;
    for (const k of m.keywords || []) if (hasKey(scan, k)) score += 3;
    // 키워드가 없을 때를 대비한 간단한 단어 겹침 점수
    const words = (m.content || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2);
    for (const w of new Set(words)) if (scan.includes(w)) score += 0.5;
    if (m.type === 'relationship') score += 1; // 관계 변화는 조금 더 우선
    return { m, score };
  }).filter((x) => x.score >= 1).sort((a, b) => b.score - a.score || b.m.createdAt - a.m.createdAt);
  // 최근 관계 기록 1개는 항상 포함 (관계 일관성)
  const lastRel = memories.filter((m) => m.type === 'relationship' && !m.pinned).sort((a, b) => b.createdAt - a.createdAt)[0];
  const chosen = scored.slice(0, max).map((x) => x.m);
  if (lastRel && !chosen.includes(lastRel)) chosen.push(lastRel);
  return { pinned, related: chosen };
}

const MEMORY_LABEL = { fact: '정보', event: '사건', relationship: '관계', pinned: '고정' };

/**
 * 전체 프롬프트 조립
 * @param {object} ctx
 *   chat, characters[], speaker(이번에 말할 캐릭터), persona, worlds[], messages[](저장된 전체), memories[]
 *   mode: 'normal' | 'continue' | 'narrate' | 'impersonate'
 *   pendingUserText: 아직 저장 전인 사용자 입력 (선택)
 *   gen: { maxTokens }
 */
export function buildPrompt(ctx) {
  const s = settings();
  const { chat, characters, persona, worlds = [], memories = [], mode = 'normal' } = ctx;
  const isGroup = characters.length > 1;
  // ensemble: 그룹 채팅에서 AI 호출 한 번으로 여러 인물이 함께 응답 (누가 말할지는 AI가 정함)
  const ensemble = !!ctx.ensemble && mode !== 'impersonate';
  const speaker = ensemble ? null : ctx.speaker;
  const vars = { char: ensemble ? characters.map((c) => c.name).join(', ') : (speaker?.name || ''), user: persona?.name || '사용자' };
  const allMsgs = ctx.messages.filter((m) => !m.hidden);

  // 키워드 검색 범위: 최근 N개 메시지
  const scanDepth = s.lorebook.scanDepth || 6;
  const scanText = allMsgs.slice(-scanDepth).map(msgText).join('\n') + '\n' + (ctx.pendingUserText || '');

  // 각 섹션: dyn=false(매번 같은 내용 → 프롬프트 캐싱 대상) / dyn=true(상황에 따라 변함)
  //          hidden=true(내장 세계관의 숨은 설정 → 프롬프트 확인 화면에서 가림)
  const sections = [];
  const add = (title, text, o = {}) => { if (text && text.trim()) sections.push({ title, text: text.trim(), dyn: false, hidden: false, ...o }); };
  const builtinWorld = usesBuiltinWorld(characters);

  // 1. 기본 지침
  if (mode === 'impersonate') {
    add('기본 지침', fillVars(`지금부터 당신은 {{user}}의 입장에서 다음 대사와 행동을 작성합니다.
- {{user}}의 설정과 지금까지의 말투에 맞게, {{user}}의 시점으로 짧게 작성하세요.
- {{char}}의 행동이나 대사는 쓰지 마세요.
- 행동·지문은 *별표*로 감싸고 대사는 따옴표 없이 쓰세요. 설명이나 머리말 없이 내용만 출력하세요.`, vars));
  } else {
    add('기본 지침', fillVars(s.prompt.main || '', vars));
  }
  if (ensemble) {
    add('여러 인물 장면 (응답 형식)', fillVars(ensembleRules(characters, chat?.group?.maxSpeakers || 3, { openCast: !!ctx.openCast }), vars), { dyn: true });
  } else if (isGroup && mode !== 'impersonate') {
    add('그룹 채팅', fillVars(`이 대화는 여러 캐릭터가 함께하는 그룹 채팅입니다. 참여자: ${characters.map((c) => c.name).join(', ')}, 그리고 {{user}}.
이번 응답에서 당신은 오직 {{char}}만 연기합니다. 다른 캐릭터의 대사나 행동은 쓰지 마세요. 응답 앞에 이름을 붙이지 마세요.
각 캐릭터의 성격, 말투, 서로의 관계를 일관되게 유지하세요.`, vars), { dyn: true });
  }

  // 2. 세계관 (사용자 세계관의 '항상 포함' 항목) + 내장 세계관
  const { core, lore } = selectWorldInfo(worlds, scanText, vars);
  add('세계관', core);
  const game = builtinWorld ? gameSections({ characters, speaker: ensemble ? (characters.find((c) => c.narrator) || null) : speaker, mode, scanText, vars, ensemble }) : [];
  for (const x of game.filter((x) => !x.dyn)) sections.push(x);

  // 3. 캐릭터 (내장 인물의 설정은 숨김 처리)
  if (ensemble) {
    // 함께 연기할 모든 참여자의 설정 (참여자 구성이 같으면 매번 같은 내용 → 캐싱됨)
    for (const c of characters) {
      const cv = { ...vars, char: c.name };
      add(`인물: ${c.name} (@${tagName(c)})`, characterCard(c, cv), { hidden: !!c.builtin && !c.narrator });
      if (c.narrator && c.instructions) add('서술자 지침', fillVars(c.instructions, cv));
    }
  } else {
    if (speaker) add(isGroup ? `캐릭터: ${speaker.name} (이번 응답의 화자)` : `캐릭터: ${speaker.name}`, characterCard(speaker, vars), { hidden: !!speaker.builtin && !speaker.narrator });
    if (speaker?.narrator && speaker.instructions) add('서술자 지침', fillVars(speaker.instructions, vars));
    if (isGroup) for (const c of characters) if (c.id !== speaker?.id) add(`다른 참여자: ${c.name}`, characterCard(c, { ...vars, char: c.name }, true), { hidden: !!c.builtin, dyn: true });
  }

  // 4. 페르소나
  if (persona) add(`사용자({{user}}) 정보`.replace('{{user}}', vars.user), personaCard(persona, vars));

  // 5. 대화 예시 + 고정 지침 (정적)
  const actors = ensemble ? characters : (speaker ? [speaker] : []);
  if (mode !== 'impersonate') for (const c of actors) if (c.examples?.trim()) add(`${c.name}의 대화 예시 (말투 참고용, 실제 있었던 일 아님)`, fillVars(c.examples, { ...vars, char: c.name }), { hidden: !!c.builtin });
  const fixedExtra = [s.prompt.extra, ...actors.filter((c) => !c.narrator).map((c) => c.instructions)].filter((x) => x && x.trim()).map((x) => fillVars(x, vars)).join('\n');
  add('추가 지침', fixedExtra);

  // ----- 여기부터 동적 -----
  // 6. 로어북 (예산 안에서 우선순위 순)
  if (lore.length) {
    const budget = s.lorebook.budgetTokens || 1500;
    let used = 0;
    const picked = [];
    const seen = new Set();
    for (const l of lore.sort((a, b) => b.priority - a.priority)) {
      if (seen.has(l.text)) continue;
      const t = estimateTokens(l.text);
      if (used + t > budget) continue;
      used += t; picked.push(l); seen.add(l.text);
    }
    add('관련 설정 (로어북)', picked.map((l) => `- ${l.text}`).join('\n'), { dyn: true, lines: picked.map((l) => ({ text: l.text, hidden: !!l.hidden, title: l.title })) });
    ctx.__lore = picked;
  }

  // 7. 게임 상황 (장소, 호감도, 장면 인물)
  for (const x of game.filter((x) => x.dyn)) sections.push(x);

  // 8. 장기 기억
  const summary = chat?.summary?.text?.trim();
  add('지금까지의 줄거리 요약', summary, { dyn: true });
  const mem = selectMemories(memories, scanText, s.memory.maxRetrieved || 8);
  add('반드시 기억할 사항', mem.pinned.map((m) => `- ${m.content}`).join('\n'), { dyn: true });
  add('관련 기억', mem.related.map((m) => `- (${MEMORY_LABEL[m.type] || '기억'}) ${m.content}`).join('\n'), { dyn: true });

  // 9. 채팅방 전용 지침
  add('이 채팅방의 지침', chat?.authorNote ? fillVars(chat.authorNote, vars) : '', { dyn: true });

  const systemStatic = sections.filter((x) => !x.dyn).map((x) => block(x.title, x.text)).join('\n\n');
  const systemDynamic = sections.filter((x) => x.dyn).map((x) => block(x.title, x.text)).join('\n\n');
  const system = [systemStatic, systemDynamic].filter(Boolean).join('\n\n');
  const systemTokens = estimateTokens(system);

  // ---------- 최근 대화 (토큰 예산 안에서) ----------
  const maxOut = ctx.gen?.maxTokens || s.gen.maxTokens || 1024;
  const contextBudget = (s.gen.contextTokens || 32000) - systemTokens - maxOut - 300;
  const histBudget = Math.max(500, Math.min(s.gen.historyTokens || 6000, contextBudget));
  const maxMsgs = s.gen.maxHistoryMessages || 60;
  const charName = (id) => characters.find((c) => c.id === id)?.name || '캐릭터';

  const charOf = (id) => characters.find((c) => c.id === id) || (ctx.pool || []).find((c) => c.id === id);
  const toApi = (m) => {
    const text = fillVars(msgText(m), vars);
    if (m.role === 'user') return { role: 'user', content: text };
    if (m.role === 'narrator') return { role: 'user', content: `[상황 설명] ${text}` };
    if (ensemble) {
      // 여러 인물 응답은 그대로(@이름 형식), 한 인물 응답은 @이름을 붙여 같은 형식으로
      if (m.ensemble) return { role: 'assistant', content: text };
      const c = charOf(m.characterId);
      return { role: 'assistant', content: `@${c ? tagName(c) : '인물'}\n${text}` };
    }
    if (isGroup && m.characterId !== speaker?.id) return { role: 'assistant', content: `${charName(m.characterId)}: ${text}` };
    if (isGroup && mode === 'impersonate') return { role: 'assistant', content: `${charName(m.characterId)}: ${text}` };
    return { role: 'assistant', content: text };
  };

  const history = [];
  let used = 0;
  let windowStart = allMsgs.length;
  for (let i = allMsgs.length - 1; i >= 0; i--) {
    const api = toApi(allMsgs[i]);
    const t = estimateTokens(api.content) + 4;
    if (history.length >= maxMsgs || (used + t > histBudget && history.length > 0)) break;
    history.unshift(api);
    used += t;
    windowStart = i;
  }
  if (ctx.pendingUserText) history.push({ role: 'user', content: ctx.pendingUserText });

  // ---------- 모드별 마지막 지시 ----------
  if (mode === 'continue') {
    history.push({ role: 'user', content: '[직전 응답이 중간에 끊겼습니다. 이미 쓴 내용을 반복하지 말고, 끊긴 지점에서 바로 이어서 작성하세요.]' });
  } else if (mode === 'narrate') {
    history.push({ role: 'user', content: ensemble
      ? fillVars('[{{user}}는 잠시 말없이 상황을 지켜봅니다. 인물들이 먼저 행동하거나 말을 걸며 이야기를 자연스럽게 진행하세요.]', vars)
      : fillVars('[{{user}}는 잠시 말없이 상황을 지켜봅니다. {{char}}이(가) 먼저 행동하거나 말을 걸며 이야기를 자연스럽게 진행하세요.]', vars) });
  } else if (mode === 'impersonate') {
    // 역할을 바꿔 보이도록: 사용자 메시지는 그대로 두고 마지막에 지시
    history.push({ role: 'user', content: fillVars('[위 대화에 이어질 {{user}}의 다음 대사/행동을 {{user}}의 입장에서 작성하세요.]', vars) });
  } else if (ensemble && history.length && history[history.length - 1].role === 'assistant') {
    history.push({ role: 'user', content: '[이어서 장면을 진행하세요.]' });
  } else if (isGroup && history.length && history[history.length - 1].role === 'assistant') {
    history.push({ role: 'user', content: fillVars('[{{char}}의 차례입니다.]', vars) });
  }

  // 마지막 사용자 메시지 끝에 짧은 형식 확인 문구를 붙임 (긴 지침보다 가장 최근 지시를 잘 따르는 모델—특히 Gemini—의 장황함·형식 이탈 방지)
  const reminder = s.prompt.reminder !== false && mode !== 'impersonate' && mode !== 'continue' ? fillVars(replyReminder({ ensemble, maxSpeakers: chat?.group?.maxSpeakers || 3, length: s.prompt.length, narrator: !!speaker?.narrator }), vars) : '';
  if (reminder && history.length && history[history.length - 1].role === 'user') {
    const last = history[history.length - 1];
    history[history.length - 1] = { ...last, content: `${last.content}\n\n${reminder}` };
  }

  return {
    system, systemStatic, systemDynamic, messages: history, windowStart,
    debug: {
      sections: sections.map((x) => ({ ...x, tokens: estimateTokens(x.text) })),
      systemTokens, historyTokens: used, historyCount: history.length,
      totalMessages: allMsgs.length, lore: ctx.__lore || [],
      memories: [...mem.pinned, ...mem.related],
    },
  };
}

/** 모델이 실수로 붙인 "이름:" 접두어 제거 (그룹 채팅) */
export function stripNamePrefix(text, name) {
  if (!name) return text;
  const re = new RegExp('^\\s*(\\*\\*)?' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\*\\*)?\\s*[:：]\\s*');
  return text.replace(re, '');
}

/** 답변 길이 설정 → 문구 */
export const LENGTHS = {
  short: { label: '짧게', rule: '1~2문단(약 300자 이내). 가벼운 대화는 한두 문장' },
  normal: { label: '보통', rule: '2~3문단 이내(약 600자 이내). 가벼운 대화는 한두 문장' },
  long: { label: '길게', rule: '3~5문단(약 1200자 이내)' },
};
/** 마지막 메시지 뒤에 붙는 형식 확인 문구 (AI에게만 보임) */
export function replyReminder({ ensemble = false, maxSpeakers = 3, length = 'normal', narrator = false } = {}) {
  const len = (LENGTHS[length] || LENGTHS.normal).rule;
  const parts = [`길이: ${len}, 문장은 끝까지 맺기`, '행동·표정·생각은 *별표*, 대사는 따옴표 없이', '이름 머리말·제목·해설 금지', '{{user}}의 말과 행동은 쓰지 않기'];
  if (ensemble) parts.unshift(`말할 인물(최대 ${maxSpeakers}명)마다 "@이름" 줄로 시작`);
  if (narrator) parts.splice(1, 1, '장면은 *별표* 지문, 인물 대사는 새 줄에 [이름] 대사');
  return `(응답 형식 확인 — ${parts.join(' / ')})`;
}

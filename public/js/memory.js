// =============================================================
// memory.js — 장기 기억 시스템
//  - 프롬프트에서 밀려난 오래된 대화를 AI로 요약해 "줄거리 요약"에 누적
//  - 요약하면서 중요한 정보/사건/관계 변화를 "기억" 항목으로 추출
//  - 기억은 채팅방별로 따로 저장되며, 사용자가 직접 보고 수정/삭제/고정할 수 있다
// =============================================================
import * as store from './store.js';
import { generate, resolveModel } from './llm.js';
import { uid } from './utils.js';

const running = new Set(); // 채팅방별 중복 실행 방지

function summaryModel(chat, character) {
  const m = store.settings().memory;
  if (m.summaryProviderId && m.summaryModel) return { providerId: m.summaryProviderId, model: m.summaryModel };
  const r = resolveModel({ chat, character });
  return { providerId: r.providerId, model: r.model };
}

function transcript(messages, characters, persona) {
  const name = (m) => {
    if (m.role === 'user') return persona?.name || '사용자';
    if (m.role === 'narrator') return '상황';
    return characters.find((c) => c.id === m.characterId)?.name || '캐릭터';
  };
  return messages.map((m) => `${name(m)}: ${store.msgText(m)}`).join('\n\n');
}

function parseResult(text) {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const j = JSON.parse(text.slice(start, end + 1));
      return { summary: String(j.summary || '').trim(), memories: Array.isArray(j.memories) ? j.memories : [] };
    } catch { /* 아래에서 처리 */ }
  }
  return { summary: text.trim(), memories: [] };
}

/**
 * 메시지 범위를 요약하여 채팅방 요약/기억에 반영
 * @param chat 채팅방 객체 (저장까지 이 함수가 처리)
 * @param upTo 요약할 마지막 위치(배타적). 메시지 배열 인덱스 기준
 */
export async function summarizeRange(chat, { upTo, characters, persona, onProgress } = {}) {
  if (running.has(chat.id)) return { skipped: true };
  running.add(chat.id);
  try {
    const all = (await store.getMessages(chat.id)).filter((m) => !m.hidden);
    const from = chat.summary?.coveredCount || 0;
    upTo = Math.min(upTo ?? all.length, all.length);
    if (upTo <= from) return { skipped: true };

    const memCfg = store.settings().memory;
    const { providerId, model } = summaryModel(chat, characters[0]);
    let covered = from;
    let summary = chat.summary?.text || '';
    let added = 0;
    const existing = await store.getMemories(chat.id);
    const existingSet = new Set(existing.map((m) => m.content.trim()));

    // 한 번에 너무 많이 보내지 않도록 40개씩 나눠서 처리
    while (covered < upTo) {
      const chunkEnd = Math.min(upTo, covered + 40);
      const chunk = all.slice(covered, chunkEnd);
      onProgress?.(covered, upTo);
      const system = `당신은 장기 롤플레이 대화의 기록 담당자입니다. 이전 요약과 새 대화 내용을 바탕으로 이야기의 연속성을 유지하는 데 필요한 정보를 정리합니다.
반드시 아래 JSON 형식으로만 응답하세요. 다른 말은 쓰지 마세요.
{
  "summary": "이전 요약과 새 내용을 합친 전체 줄거리 요약. 시간 순서대로, 중요한 사건·결정·약속·감정 변화 중심으로 900자 이내 한국어.",
  "memories": [
    {"type": "fact|event|relationship", "content": "한 문장으로 된 기억할 사항", "keywords": ["검색용 핵심 단어", "인물명/장소명"]}
  ]
}
- fact: 인물에 대해 새로 알게 된 사실(취향, 비밀, 과거 등)
- event: 이후에도 영향을 주는 중요한 사건이나 약속
- relationship: 캐릭터와 사용자 사이 관계/감정의 변화 (예: "서로 말을 놓기로 했다")
- memories는 새 대화 내용에서 새로 생긴 것만 0~6개. 사소한 잡담은 제외.`;
      const user = `[이전 요약]\n${summary || '(없음)'}\n\n[새 대화 내용]\n${transcript(chunk, characters, persona)}`;
      const r = await generate({
        providerId, model, system, messages: [{ role: 'user', content: user }],
        temperature: 0.3, maxTokens: 2000, stream: false, kind: 'summary', chatId: chat.id,
      });
      const parsed = parseResult(r.text);
      if (parsed.summary) summary = parsed.summary;
      if (memCfg.extractMemories) {
        for (const m of parsed.memories.slice(0, 8)) {
          const content = String(m.content || '').trim();
          if (!content || existingSet.has(content)) continue;
          existingSet.add(content);
          await store.saveMemory({
            id: uid(), chatId: chat.id, type: ['fact', 'event', 'relationship'].includes(m.type) ? m.type : 'fact',
            content, keywords: Array.isArray(m.keywords) ? m.keywords.map(String).slice(0, 6) : [],
            pinned: false, source: 'auto', createdAt: Date.now(),
          });
          added++;
        }
      }
      covered = chunkEnd;
      // 중간 결과도 저장 (도중에 실패해도 진행분은 유지)
      const fresh = await store.getOne('chats', chat.id);
      if (!fresh) return { skipped: true };
      fresh.summary = { text: summary, coveredCount: covered, updatedAt: Date.now() };
      await store.save('chats', fresh);
      Object.assign(chat, fresh);
    }
    return { summary, added, covered };
  } finally {
    running.delete(chat.id);
  }
}

/** 응답 생성 후 호출: 프롬프트에서 밀려난 메시지가 충분히 쌓였으면 자동 요약 */
export async function maybeAutoSummarize(chat, windowStart, ctx) {
  const m = store.settings().memory;
  if (!m.autoSummary) return null;
  const covered = chat.summary?.coveredCount || 0;
  if (windowStart - covered < (m.summarizeBatch || 16)) return null;
  return summarizeRange(chat, { upTo: windowStart, ...ctx });
}

export function isSummarizing(chatId) { return running.has(chatId); }

/** 요약 초기화 (처음부터 다시 요약하고 싶을 때) */
export async function resetSummary(chat) {
  chat.summary = { text: '', coveredCount: 0, updatedAt: Date.now() };
  await store.save('chats', chat);
}

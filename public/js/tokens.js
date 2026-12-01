// =============================================================
// tokens.js — 토큰 수 추정과 비용 계산
// 정확한 토큰 수는 모델마다 다르다. API가 실제 사용량을 알려주면 그 값을 쓰고,
// 알려주지 않을 때만 아래 추정치를 사용한다 (화면에 "추정"으로 표시).
// =============================================================
import { settings } from './store.js';

/** 대략적인 토큰 수: 영문 약 4글자=1토큰, 한글 약 1글자=0.8토큰 */
export function estimateTokens(text) {
  if (!text) return 0;
  let ascii = 0, other = 0;
  for (const ch of String(text)) {
    if (ch.charCodeAt(0) < 128) ascii++; else other++;
  }
  return Math.ceil(ascii / 4 + other * 0.8);
}

export function estimateMessagesTokens(messages) {
  let n = 0;
  for (const m of messages) n += estimateTokens(m.content) + 4;
  return n;
}

/** 가격 키: "제공업체ID::모델ID" */
export function priceKey(providerId, model) { return `${providerId}::${model}`; }

/** 설정된 가격(USD / 100만 토큰). 없으면 null */
export function getPrice(providerId, model) {
  return settings().prices?.[priceKey(providerId, model)] || null;
}

/** 비용 계산. 캐시된 입력 토큰은 입력 단가의 10%로 추정 (서비스마다 할인율이 다름: 대략 50~90% 할인) */
export function calcCost(providerId, model, inputTokens, outputTokens, cachedTokens = 0) {
  const p = getPrice(providerId, model);
  if (!p) return null;
  const cached = Math.min(cachedTokens || 0, inputTokens || 0);
  const cacheRate = p.cached != null && p.cached !== '' ? +p.cached : (+p.in || 0) * 0.1;
  return (((inputTokens || 0) - cached) * (+p.in || 0) + cached * cacheRate + (outputTokens || 0) * (+p.out || 0)) / 1e6;
}

// =============================================================
// budget.js — 원화 비용 표시, 월 예산, 예산 소진 시 무료 모델 자동 전환
//  - 비용은 설정 › 사용량의 "모델 가격(USD)"으로 계산한 예상치다.
//  - 원화 표시는 설정한 환율(기본 1달러 = 1,450원)로 환산한다.
// =============================================================
import * as store from './store.js';

export const BUDGET_PRESETS = [5000, 10000, 15000, 30000];

/** 1달러 = 몇 원 */
export function krwRate() {
  const r = +store.settings().limits?.krwPerUsd;
  return r > 0 ? r : 1450;
}

/** USD 금액 → "₩1,234" (아주 작은 금액은 소수점 표시) */
export function formatKRW(usd) {
  const w = (usd || 0) * krwRate();
  if (!w) return '₩0';
  if (w < 1) return '₩' + w.toFixed(2);
  if (w < 10) return '₩' + w.toFixed(1);
  return '₩' + Math.round(w).toLocaleString('ko-KR');
}

/** 월 예산 (USD 환산). 원화 예산을 우선, 예전 버전의 USD 예산도 인식. 0 = 제한 없음 */
export function monthlyBudgetUSD() {
  const l = store.settings().limits || {};
  if (+l.monthlyBudgetKRW > 0) return +l.monthlyBudgetKRW / krwRate();
  return +l.monthlyBudgetUSD || 0;
}

export function monthStart(now = new Date()) {
  return new Date(now.getFullYear(), now.getMonth(), 1).getTime();
}

/** 이번 달 예상 사용액(USD) */
export async function monthSpendUSD() {
  const from = monthStart();
  const rows = await store.listUsage();
  return rows.filter((r) => r.ts >= from).reduce((a, r) => a + (r.cost || 0), 0);
}

/** 예산 상태 { spent, budget, ratio, over } (USD 기준) */
export async function budgetStatus() {
  const spent = await monthSpendUSD();
  const budget = monthlyBudgetUSD();
  return { spent, budget, ratio: budget ? spent / budget : 0, over: budget > 0 && spent >= budget };
}

/** 예산 소진 시 사용할 무료(또는 저렴한) 모델. 설정 안 했으면 null */
export function fallbackModel() {
  const f = store.settings().limits?.fallback;
  if (!f?.providerId || !f?.model) return null;
  if (!store.getProvider(f.providerId)) return null;
  return { providerId: f.providerId, model: f.model };
}

/** 가격이 입력되지 않은 모델인지 (예산 계산에서 빠짐) */
export function isUnpriced(providerId, model) {
  return !store.settings().prices?.[`${providerId}::${model}`];
}

/** 무료로 보이는 모델 (가격 0 또는 OpenRouter의 ":free" 모델) */
export function looksFree(providerId, model) {
  if (/:free$/i.test(model || '')) return true;
  const p = store.settings().prices?.[`${providerId}::${model}`];
  return !!p && !(+p.in) && !(+p.out);
}

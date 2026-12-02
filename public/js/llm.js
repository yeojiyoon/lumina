// =============================================================
// llm.js — AI 모델 호출의 중심
//  - 직접 호출(브라우저 → AI 서비스) 또는 프록시 호출(브라우저 → 내 Netlify 함수 → AI 서비스)
//  - 스트리밍, 중단, 오류 안내, 사용량/비용 기록, 사용 한도 확인
// =============================================================
import { PROVIDER_TYPES, baseUrlOf, buildRequest, authHeaders, parseStream, parseJSON, modelsRequest, parseModels, StreamError } from './providers.js';
import * as store from './store.js';
import { estimateTokens, estimateMessagesTokens, calcCost } from './tokens.js';
import { redactSecrets } from './utils.js';
import { budgetStatus, formatKRW, fallbackModel } from './budget.js';

export class LLMError extends Error {
  constructor(message, { status = 0, detail = '', kind = 'api' } = {}) {
    super(message);
    this.status = status;
    this.detail = redactSecrets(detail).slice(0, 600);
    this.kind = kind;
  }
}

/** HTTP 상태 코드와 응답 내용을 이해하기 쉬운 한국어 메시지로 변환 */
function friendlyError(status, raw, p) {
  let msg = '';
  try { const j = JSON.parse(raw); msg = j.error?.message || j.message || j.error || ''; if (typeof msg !== 'string') msg = JSON.stringify(msg); } catch { msg = raw || ''; }
  const label = PROVIDER_TYPES[p?.type]?.label || 'AI 서비스';
  const low = msg.toLowerCase();
  if (status === 401 || status === 403) {
    if (low.includes('app token') || low.includes('access token')) return '프록시 접근 토큰이 올바르지 않습니다. 설정 › API 연결 › 프록시 설정에서 토큰을 확인하세요.';
    return `${label} API 키가 올바르지 않거나 권한이 없습니다. 키를 다시 확인해 주세요.`;
  }
  if (status === 402 || low.includes('insufficient_quota') || low.includes('credit balance') || low.includes('insufficient balance') || low.includes('billing')) {
    return `${label} 계정의 잔액(크레딧)이 부족하거나 결제 정보가 없습니다. 해당 서비스의 결제 페이지에서 확인해 주세요.`;
  }
  if (status === 429) return `요청이 너무 많거나 사용량 한도를 초과했습니다. 잠시 후 다시 시도하거나 ${label}의 사용량 한도를 확인해 주세요.`;
  if (status === 404) return `모델 또는 주소를 찾을 수 없습니다. 모델 ID와 API 주소(엔드포인트)를 확인해 주세요.`;
  if (status === 413 || low.includes('context length') || low.includes('too long') || low.includes('maximum context')) return '보내는 내용이 모델의 최대 길이를 넘었습니다. 설정에서 "최근 대화 토큰 예산"을 줄이거나 요약을 실행해 주세요.';
  if (status === 400) return `요청이 거부되었습니다: ${msg || '요청 형식 오류'}`;
  if (status === 408 || status === 504) return '응답 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.';
  if (status >= 500) return `${label} 서버에 일시적인 문제가 있습니다 (${status}). 잠시 후 다시 시도해 주세요.`;
  return msg || `알 수 없는 오류 (${status})`;
}

/**
 * 사용 한도 확인 (설정 › 사용량 › 한도)
 * @returns {{ message: string, canFallback: boolean } | null}
 *  - 하루 요청 수 초과: 무조건 멈춤
 *  - 월 예산 초과: 무료 모델이 지정돼 있으면 그 모델로 전환 가능
 */
export async function checkLimits() {
  const { dailyRequests } = store.settings().limits || {};
  if (dailyRequests) {
    const now = new Date();
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const n = (await store.listUsage()).filter((r) => r.ts >= dayStart).length;
    if (n >= dailyRequests) return { message: `오늘 요청 횟수 한도(${dailyRequests}회)에 도달했습니다. 설정 › 사용량에서 한도를 변경할 수 있습니다.`, canFallback: false };
  }
  const b = await budgetStatus();
  if (b.over) {
    return {
      message: `이번 달 예산(${formatKRW(b.budget)})을 다 썼습니다 (사용 ${formatKRW(b.spent)}). 설정 › 사용량에서 예산을 늘리거나, "예산 소진 시 무료 모델"을 지정하면 계속 대화할 수 있습니다.`,
      canFallback: true,
    };
  }
  return null;
}

/** 실제 HTTP 요청 (직접 또는 프록시) */
async function send(p, { path, method = 'POST', headers = {}, body }, signal) {
  if (p.useProxy) {
    const s = store.settings().proxy;
    const res = await fetch(s.url || '/api/llm', {
      method: 'POST', signal,
      headers: { 'content-type': 'application/json', 'x-app-token': s.token || '' },
      body: JSON.stringify({ provider: p.type, path, method, headers, body }),
    });
    return res;
  }
  const base = baseUrlOf(p);
  if (!base) throw new LLMError('API 주소(엔드포인트)가 설정되지 않았습니다.', { kind: 'config' });
  if (!p.apiKey && p.type !== 'custom') throw new LLMError('API 키가 등록되지 않았습니다. 설정 › API 연결에서 키를 입력해 주세요.', { kind: 'config' });
  return fetch(base + path, {
    method, signal,
    headers: { ...headers, ...authHeaders(p, p.apiKey) },
    body: body ? JSON.stringify(body) : undefined,
  });
}

/** 사용할 모델/옵션 결정: 채팅방 설정 > 캐릭터 설정 > 전역 설정 */
export function resolveModel({ chat, character } = {}) {
  const g = store.settings().gen;
  const pick = (o) => (o && o.providerId && o.model ? o : null);
  const o = pick(chat?.modelOverride) || pick(character?.modelOverride) || null;
  const base = { providerId: g.providerId, model: g.model, temperature: g.temperature, maxTokens: g.maxTokens, topP: g.topP };
  if (!o) return base;
  return {
    ...base, providerId: o.providerId, model: o.model,
    temperature: o.temperature ?? base.temperature,
    maxTokens: o.maxTokens || base.maxTokens,
  };
}

/**
 * AI 응답 생성
 * @param {object} o
 *  - providerId, model, system, messages[{role:'user'|'assistant', content}]
 *  - temperature, maxTokens, topP, stream
 *  - signal(AbortSignal), onDelta(text)
 *  - kind('chat'|'summary'|'test'...), chatId
 * @returns {{ text, usage, estimated, cost, aborted, model, providerId, fellBack }}
 *  - fellBack: 예산 소진으로 무료 모델로 바꿔 응답했으면 { from, to }
 */
export async function generate(o) {
  let p = store.getProvider(o.providerId);
  let fellBack = null;
  if (o.kind !== 'test') {
    const lim = await checkLimits();
    if (lim) {
      // 월 예산 소진 → 무료 모델이 지정돼 있으면 그 모델로 대신 응답 (대화 기록은 그대로 사용)
      const fb = lim.canFallback ? fallbackModel() : null;
      if (!fb) throw new LLMError(lim.message, { kind: 'limit' });
      if (fb.providerId !== o.providerId || fb.model !== o.model) {
        fellBack = { from: o.model, to: fb.model };
        o = { ...o, providerId: fb.providerId, model: fb.model };
        p = store.getProvider(fb.providerId);
      }
    }
  }
  if (!p) throw new LLMError('사용할 AI 서비스가 선택되지 않았습니다. 설정 › API 연결에서 서비스를 등록하고 기본 모델을 선택해 주세요.', { kind: 'config' });
  if (!o.model) throw new LLMError('모델이 선택되지 않았습니다. 설정 › 생성 옵션에서 모델을 선택해 주세요.', { kind: 'config' });

  const stream = o.stream !== false && store.settings().gen.stream !== false;
  const params = {
    model: o.model, system: o.system, systemStatic: o.systemStatic, systemDynamic: o.systemDynamic, messages: o.messages,
    temperature: o.temperature ?? 0.9, maxTokens: o.maxTokens || 1024, topP: o.topP ?? 1,
    stream, omitSampling: !!p.omitSampling,
  };

  let text = '';
  let usage = null;
  let aborted = false;
  let finish = '';
  const onDelta = (t) => { text += t; o.onDelta?.(t); };

  const attempt = async (prm) => {
    const req = buildRequest(p, prm);
    let res;
    try {
      res = await send(p, { path: req.path, headers: req.headers, body: req.body }, o.signal);
    } catch (e) {
      if (e.name === 'AbortError') throw e;
      if (e instanceof LLMError) throw e;
      throw new LLMError(p.useProxy
        ? '프록시 서버에 연결하지 못했습니다. 인터넷 연결과 Netlify 배포 상태를 확인해 주세요.'
        : '서버에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요. 이 서비스가 브라우저 직접 호출을 막는 경우(CORS) "프록시 사용"을 켜야 합니다.',
      { kind: 'network', detail: String(e.message) });
    }
    if (!res.ok) {
      const raw = await res.text().catch(() => '');
      const err = new LLMError(friendlyError(res.status, raw, p), { status: res.status, detail: raw });
      err.raw = raw;
      throw err;
    }
    if (prm.stream && res.body) return await parseStream(req.format, res, onDelta);
    const j = await res.json();
    const r = parseJSON(req.format, j);
    if (r.text) onDelta(r.text);
    return r;
  };

  try {
    let r;
    try {
      r = await attempt(params);
    } catch (e) {
      // 일부 모델(추론형 등)은 temperature 같은 옵션을 거부한다 → 옵션 없이 한 번 재시도하고 기억해 둔다
      if (e instanceof LLMError && e.status === 400 && !params.omitSampling && /temperature|top_p|topP|sampling|unsupported (parameter|value)/i.test(e.raw || '')) {
        p.omitSampling = true;
        await store.upsertProvider(p);
        text = '';
        r = await attempt({ ...params, omitSampling: true });
      } else throw e;
    }
    usage = r.usage;
    finish = String(r.finish || '');
    if (!r.text && !text) throw new LLMError('AI가 빈 응답을 보냈습니다. 다시 생성해 보거나 최대 출력 토큰을 늘려 보세요.', { kind: 'empty' });
  } catch (e) {
    if (e.name === 'AbortError') aborted = true;
    else if (e instanceof StreamError) throw new LLMError(e.message, { kind: 'stream', detail: JSON.stringify(e.raw || '') });
    else throw e;
  }

  // 사용량 기록 (중단된 경우에도 대략 기록)
  let estimated = false;
  if (!usage) {
    estimated = true;
    usage = {
      input: estimateTokens(o.system) + estimateMessagesTokens(o.messages),
      output: estimateTokens(text),
    };
  }
  const cost = calcCost(p.id, o.model, usage.input, usage.output, usage.cached || 0);
  if (text || !aborted) {
    await store.logUsage({
      providerId: p.id, providerType: p.type, model: o.model,
      input: usage.input, output: usage.output, cached: usage.cached || 0, estimated, cost: cost || 0, priced: cost != null,
      kind: o.kind || 'chat', chatId: o.chatId || '', aborted, fellBack: !!fellBack,
    });
  }
  // truncated: 최대 출력 토큰에 걸려 문장 중간에 끊김
  const truncated = /length|max_tokens|MAX_TOKENS/i.test(finish);
  return { text, usage, estimated, cost, aborted, model: o.model, providerId: p.id, fellBack, truncated };
}

/** 모델 목록 가져오기 */
export async function fetchModels(p, signal) {
  const req = modelsRequest(p);
  let res;
  try { res = await send(p, { path: req.path, method: 'GET', headers: req.headers }, signal); }
  catch (e) { if (e instanceof LLMError) throw e; throw new LLMError('서버에 연결하지 못했습니다. (브라우저 직접 호출이 막혀 있으면 "프록시 사용"을 켜 주세요)', { kind: 'network', detail: e.message }); }
  if (!res.ok) { const raw = await res.text().catch(() => ''); throw new LLMError(friendlyError(res.status, raw, p), { status: res.status, detail: raw }); }
  return parseModels(p, await res.json());
}

/** 연결 테스트: 짧은 메시지를 보내 응답이 오는지 확인 */
export async function testConnection(p, model) {
  if (!model) {
    const models = await fetchModels(p);
    return { ok: true, message: `연결 성공 — 사용 가능한 모델 ${models.length}개를 찾았습니다.`, models };
  }
  const r = await generate({
    providerId: p.id, model, kind: 'test', stream: false,
    system: 'Reply with exactly: OK', messages: [{ role: 'user', content: 'ping' }], maxTokens: 512, temperature: 0,
  });
  return { ok: true, message: `연결 성공 — 응답: "${r.text.trim().slice(0, 40)}"` };
}

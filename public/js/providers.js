// =============================================================
// providers.js — LLM 서비스별 요청 형식과 응답(스트리밍) 해석
// 새 서비스를 추가하려면 PROVIDER_TYPES에 항목을 추가하면 된다.
// =============================================================

export const PROVIDER_TYPES = {
  openai: {
    label: 'OpenAI (GPT)', format: 'openai', base: 'https://api.openai.com/v1',
    keyUrl: 'https://platform.openai.com/api-keys', keyHint: 'sk-...',
  },
  anthropic: {
    label: 'Anthropic (Claude)', format: 'anthropic', base: 'https://api.anthropic.com/v1',
    keyUrl: 'https://platform.claude.com/settings/keys', keyHint: 'sk-ant-...',
  },
  gemini: {
    label: 'Google (Gemini)', format: 'gemini', base: 'https://generativelanguage.googleapis.com/v1beta',
    keyUrl: 'https://aistudio.google.com/apikey', keyHint: 'AIza...',
  },
  deepseek: {
    label: 'DeepSeek', format: 'openai', base: 'https://api.deepseek.com',
    keyUrl: 'https://platform.deepseek.com/api_keys', keyHint: 'sk-...',
  },
  xai: {
    label: 'xAI (Grok)', format: 'openai', base: 'https://api.x.ai/v1',
    keyUrl: 'https://console.x.ai', keyHint: 'xai-...',
  },
  openrouter: {
    label: 'OpenRouter', format: 'openai', base: 'https://openrouter.ai/api/v1',
    keyUrl: 'https://openrouter.ai/settings/keys', keyHint: 'sk-or-...',
  },
  custom: {
    label: '기타 OpenAI 호환 API', format: 'openai', base: '',
    keyUrl: '', keyHint: '서비스에서 발급한 키 (없으면 비워두기)',
  },
};

export function baseUrlOf(p) {
  return (p.baseUrl || PROVIDER_TYPES[p.type]?.base || '').replace(/\/+$/, '');
}

/** 연속된 같은 역할 메시지 합치기 + 첫 메시지를 user로 맞추기 (Claude/Gemini 요구사항) */
function normalizeMessages(messages, requireUserFirst) {
  const out = [];
  for (const m of messages) {
    if (!m.content) continue;
    const last = out[out.length - 1];
    if (last && last.role === m.role) last.content += '\n\n' + m.content;
    else out.push({ role: m.role, content: m.content });
  }
  if (requireUserFirst && (!out.length || out[0].role !== 'user')) out.unshift({ role: 'user', content: '(대화 시작)' });
  return out;
}

/**
 * 요청 만들기 (API 키는 여기서 넣지 않는다 — llm.js에서 직접/프록시 방식에 따라 처리)
 * @returns {{ path, body, headers, format }}
 */
export function buildRequest(p, { model, system, systemStatic, systemDynamic, messages, temperature, maxTokens, topP, stream, omitSampling }) {
  const type = PROVIDER_TYPES[p.type] || PROVIDER_TYPES.custom;
  const format = type.format;

  if (format === 'anthropic') {
    const body = {
      model, max_tokens: maxTokens, stream,
      messages: normalizeMessages(messages, true),
    };
    // 프롬프트 캐싱: 매번 같은 앞부분(세계관·캐릭터 설정)을 캐시해 두면 두 번째 요청부터 입력 비용이 크게 줄어든다
    if (systemStatic && systemStatic.length > 1500) {
      body.system = [{ type: 'text', text: systemStatic, cache_control: { type: 'ephemeral' } }];
      if (systemDynamic) body.system.push({ type: 'text', text: systemDynamic });
    } else if (system) body.system = system;
    if (!omitSampling) {
      body.temperature = Math.min(1, temperature);
      if (topP < 1) body.top_p = topP;
    }
    return {
      format, path: '/messages', body,
      headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01' },
    };
  }

  if (format === 'gemini') {
    const contents = normalizeMessages(messages, true).map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }],
    }));
    // Gemini 2.5/3 계열은 '생각' 토큰도 출력 한도에 포함됨 → 답변이 중간에 끊기지 않게 여유분 추가 (실제 쓴 만큼만 과금)
    const thinks = /gemini-(2\.5|[3-9])/i.test(model || '');
    const body = { contents, generationConfig: { maxOutputTokens: maxTokens + (thinks ? 1024 : 0) } };
    if (!omitSampling) { body.generationConfig.temperature = temperature; if (topP < 1) body.generationConfig.topP = topP; }
    if (system) body.systemInstruction = { parts: [{ text: system }] };
    // 롤플레이 특성상 과도한 차단을 줄이기 위해 가장 낮은 차단 단계로 설정 (서비스 정책은 그대로 적용됨)
    body.safetySettings = ['HARM_CATEGORY_HARASSMENT', 'HARM_CATEGORY_HATE_SPEECH', 'HARM_CATEGORY_SEXUALLY_EXPLICIT', 'HARM_CATEGORY_DANGEROUS_CONTENT']
      .map((category) => ({ category, threshold: 'BLOCK_ONLY_HIGH' }));
    const m = String(model).replace(/^models\//, '');
    return {
      format,
      path: stream ? `/models/${m}:streamGenerateContent?alt=sse` : `/models/${m}:generateContent`,
      body, headers: { 'content-type': 'application/json' },
    };
  }

  // OpenAI 호환 (OpenAI, DeepSeek, xAI, OpenRouter, 기타)
  const msgs = [];
  if (system) msgs.push({ role: 'system', content: system });
  msgs.push(...normalizeMessages(messages, false));
  const body = { model, messages: msgs, stream };
  // OpenAI 최신 모델은 max_tokens 대신 max_completion_tokens를 사용
  // 추론(생각)형 모델은 생각 토큰도 한도에 포함됨 → 답변이 끊기지 않게 여유분 추가 (실제 쓴 만큼만 과금)
  const thinks = /gemini-(2\.5|[3-9])|reasoner|deepseek-r1|(^|\/)o[1-9]|gpt-5|thinking|grok-[3-9]/i.test(model || '');
  const outCap = maxTokens + (thinks ? 1024 : 0);
  if (p.type === 'openai') body.max_completion_tokens = outCap; else body.max_tokens = outCap;
  if (!omitSampling) { body.temperature = temperature; if (topP < 1) body.top_p = topP; }
  if (stream && p.type !== 'custom') body.stream_options = { include_usage: true };
  const headers = { 'content-type': 'application/json' };
  if (p.type === 'openrouter') { headers['X-Title'] = 'Lumina Chat'; }
  return { format, path: '/chat/completions', body, headers };
}

/** 직접 호출 시 인증 헤더 추가 */
export function authHeaders(p, apiKey) {
  const f = (PROVIDER_TYPES[p.type] || PROVIDER_TYPES.custom).format;
  if (!apiKey) return {};
  if (f === 'anthropic') return { 'x-api-key': apiKey, 'anthropic-dangerous-direct-browser-access': 'true' };
  if (f === 'gemini') return { 'x-goog-api-key': apiKey };
  return { authorization: `Bearer ${apiKey}` };
}

// ---------- SSE(서버 전송 이벤트) 읽기 ----------
async function* readSSE(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let event = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).replace(/\r$/, '');
      buf = buf.slice(idx + 1);
      if (!line) { event = ''; continue; }
      if (line.startsWith(':')) continue; // 주석(keep-alive)
      if (line.startsWith('event:')) { event = line.slice(6).trim(); continue; }
      if (line.startsWith('data:')) yield { event, data: line.slice(5).trim() };
    }
  }
  if (buf.trim().startsWith('data:')) yield { event, data: buf.trim().slice(5).trim() };
}

export class StreamError extends Error {
  constructor(message, raw) { super(message); this.raw = raw; this.status = 'stream'; }
}

/**
 * 스트리밍 응답 해석
 * @param onDelta(textChunk) 글자가 도착할 때마다 호출
 * @returns {{ text, usage: {input, output} | null, finish }}
 */
export async function parseStream(format, response, onDelta) {
  let text = '';
  let usage = null;
  let finish = '';
  for await (const { event, data } of readSSE(response)) {
    if (data === '[DONE]') break;
    let j;
    try { j = JSON.parse(data); } catch { continue; }
    if (j.error) throw new StreamError(j.error.message || JSON.stringify(j.error), j);

    if (format === 'anthropic') {
      const t = j.type || event;
      if (t === 'message_start') { const u = j.message?.usage || {}; usage = { input: (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0), cached: u.cache_read_input_tokens || 0, output: u.output_tokens || 0 }; }
      else if (t === 'content_block_delta' && j.delta?.type === 'text_delta') { text += j.delta.text; onDelta(j.delta.text); }
      else if (t === 'message_delta') { if (j.usage) usage = { ...(usage || { input: 0 }), output: j.usage.output_tokens }; finish = j.delta?.stop_reason || finish; }
      else if (t === 'error') throw new StreamError(j.error?.message || '스트리밍 중 오류', j);
    } else if (format === 'gemini') {
      const c = j.candidates?.[0];
      for (const part of c?.content?.parts || []) {
        if (part.thought) continue; // 내부 '생각' 부분은 표시하지 않음
        if (part.text) { text += part.text; onDelta(part.text); }
      }
      if (c?.finishReason) finish = c.finishReason;
      if (j.promptFeedback?.blockReason) throw new StreamError(`안전 필터에 의해 차단되었습니다 (${j.promptFeedback.blockReason}).`, j);
      if (j.usageMetadata) usage = { input: j.usageMetadata.promptTokenCount || 0, cached: j.usageMetadata.cachedContentTokenCount || 0, output: (j.usageMetadata.candidatesTokenCount || 0) + (j.usageMetadata.thoughtsTokenCount || 0) };
    } else {
      const ch = j.choices?.[0];
      const piece = ch?.delta?.content;
      if (piece) { text += piece; onDelta(piece); }
      if (ch?.finish_reason) finish = ch.finish_reason;
      if (j.usage) usage = { input: j.usage.prompt_tokens || 0, cached: j.usage.prompt_tokens_details?.cached_tokens || j.usage.prompt_cache_hit_tokens || 0, output: j.usage.completion_tokens || 0 };
    }
  }
  if (format === 'gemini' && !text && /SAFETY|PROHIBITED|BLOCK/i.test(finish)) {
    throw new StreamError(`안전 필터에 의해 응답이 차단되었습니다 (${finish}). 표현을 바꿔 다시 시도해 보세요.`);
  }
  return { text, usage, finish };
}

/** 스트리밍이 아닌 응답 해석 */
export function parseJSON(format, j) {
  if (format === 'anthropic') {
    const text = (j.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
    const u = j.usage; return { text, usage: u ? { input: (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0), cached: u.cache_read_input_tokens || 0, output: u.output_tokens } : null, finish: j.stop_reason };
  }
  if (format === 'gemini') {
    const c = j.candidates?.[0];
    const text = (c?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
    if (!text && j.promptFeedback?.blockReason) throw new StreamError(`안전 필터에 의해 차단되었습니다 (${j.promptFeedback.blockReason}).`);
    if (!text && /SAFETY|PROHIBITED|BLOCK/i.test(c?.finishReason || '')) throw new StreamError(`안전 필터에 의해 응답이 차단되었습니다 (${c.finishReason}).`);
    const u = j.usageMetadata;
    return { text, usage: u ? { input: u.promptTokenCount || 0, output: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0) } : null, finish: c?.finishReason };
  }
  const ch = j.choices?.[0];
  return { text: ch?.message?.content || '', usage: j.usage ? { input: j.usage.prompt_tokens, cached: j.usage.prompt_tokens_details?.cached_tokens || j.usage.prompt_cache_hit_tokens || 0, output: j.usage.completion_tokens } : null, finish: ch?.finish_reason };
}

/** 모델 목록 요청 정보 */
export function modelsRequest(p) {
  const f = (PROVIDER_TYPES[p.type] || PROVIDER_TYPES.custom).format;
  if (f === 'anthropic') return { path: '/models?limit=100', headers: { 'anthropic-version': '2023-06-01' } };
  if (f === 'gemini') return { path: '/models?pageSize=200', headers: {} };
  return { path: '/models', headers: {} };
}

/** 모델 목록 응답 → [{ id, name, context, price:{in,out} }] */
export function parseModels(p, j) {
  const f = (PROVIDER_TYPES[p.type] || PROVIDER_TYPES.custom).format;
  if (f === 'gemini') {
    return (j.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes('generateContent'))
      .map((m) => ({ id: m.name.replace(/^models\//, ''), name: m.displayName || m.name, context: m.inputTokenLimit }));
  }
  if (f === 'anthropic') return (j.data || []).map((m) => ({ id: m.id, name: m.display_name || m.id }));
  const arr = j.data || j.models || [];
  return arr.map((m) => {
    const out = { id: m.id, name: m.name || m.id, context: m.context_length || m.context_window };
    // OpenRouter는 토큰당 가격을 함께 알려준다 → 100만 토큰당 가격으로 변환
    if (m.pricing && (m.pricing.prompt != null)) {
      out.price = { in: +(parseFloat(m.pricing.prompt) * 1e6).toFixed(4), out: +(parseFloat(m.pricing.completion) * 1e6).toFixed(4) };
    }
    return out;
  }).sort((a, b) => a.id.localeCompare(b.id));
}
